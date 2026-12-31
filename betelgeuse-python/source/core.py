"""Local persistence and OpenAI-compatible transport for Aurora."""
import json
from languages import tr, server_message
import sqlite3
import time
from pathlib import Path
from urllib.request import Request, urlopen
from urllib.parse import urlsplit
from urllib.error import HTTPError, URLError

DEFAULT_PERSONA = 'You are Betelgeuse, a warm, practical and attentive assistant. Answer clearly in English without exaggerating.'

LEGACY_DEFAULT = 'Você é Betelgeuse, uma assistente doméstica acolhedora, prática e atenciosa. Responda em português brasileiro, com clareza e sem exageros.'

def local_persona(value):
    """Follow the UI only for the exact built-in default, including legacy databases."""
    return tr(DEFAULT_PERSONA) if value in ('', DEFAULT_PERSONA, LEGACY_DEFAULT) else value


def normalize_url(value):
    value = value.strip().rstrip('/')
    parsed = urlsplit(value)
    if parsed.scheme not in ('http', 'https') or not parsed.hostname or parsed.username or parsed.password or parsed.query or parsed.fragment:
        raise ValueError(tr('Enter an address such as http://localhost:1234/v1 without a password or query parameters.'))
    return value if value.endswith('/v1') else value + '/v1'

def _request(base, token, path, payload=None, optional=False):
    headers = {'Content-Type': 'application/json'}
    if token:
        headers['Authorization'] = 'Bearer ' + token
    req = Request(normalize_url(base) + path, data=None if payload is None else json.dumps(payload).encode(), headers=headers)
    try:
        with urlopen(req, timeout=180 if payload else 12) as response:
            return json.load(response)
    except HTTPError as exc:
        if optional and exc.code==404: return None
        if exc.code in (401, 403):
            raise ValueError(tr('Access denied. Check the token in Settings.')) from exc
        try:
            detail=json.loads(exc.read(4096)).get('detail')
            if isinstance(detail,str): raise ValueError(server_message(detail[:500])) from exc
        except (json.JSONDecodeError,UnicodeDecodeError,AttributeError): pass
        raise ValueError(tr('Server error {exc.code}. Check the model and LM Studio dashboard.').format(exc=exc)) from exc
    except (URLError, TimeoutError, OSError) as exc:
        raise ValueError(tr('Could not reach the server. Check the address, LM Studio and the network. If the model is slow, try a shorter message.')) from exc

def request_api(base, token, path, payload=None):
    if path=='/chat/completions' and payload is not None:
        info=_request(base,token,'/aurora/info',optional=True)
        if isinstance(info,dict) and info.get('protocol')=='aurora-jobs-v1':
            job=_request(base,token,'/aurora/jobs',payload)
            jid=job.get('id','')
            if not jid or not all(c.isalnum() or c in '_-' for c in jid): raise ValueError(tr('The server returned an invalid identifier.'))
            deadline=time.monotonic()+540
            while time.monotonic()<deadline:
                result=_request(base,token,'/aurora/jobs/'+jid)
                if result.get('state')=='done': return result['result']
                if result.get('state') == 'error':
                    raise ValueError(server_message(result.get('error') or tr('Server error.')))
                time.sleep(2)
            raise ValueError(tr('The server timed out. Try again shortly.'))
    return _request(base,token,path,payload)

class Store:
    def __init__(self, path):
        Path(path).parent.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(path)
        self.db.row_factory = sqlite3.Row
        self.db.executescript('''
          CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
          CREATE TABLE IF NOT EXISTS profiles (id INTEGER PRIMARY KEY, name TEXT NOT NULL, details TEXT NOT NULL, persona TEXT NOT NULL);
          CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY, profile INTEGER NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL);
          CREATE TABLE IF NOT EXISTS items (id INTEGER PRIMARY KEY, profile INTEGER NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, due TEXT, done INTEGER NOT NULL DEFAULT 0);
        ''')
    def get(self, key, default=''):
        row = self.db.execute('SELECT value FROM settings WHERE key=?', (key,)).fetchone()
        return row[0] if row else default
    def set(self, key, value):
        self.db.execute('INSERT OR REPLACE INTO settings VALUES (?,?)', (key, value))
        self.db.commit()
    def profiles(self):
        return self.db.execute('SELECT * FROM profiles ORDER BY id').fetchall()
    def save_profile(self, name, details, persona, pid=None):
        if not name.strip():
            raise ValueError(tr('Enter a name.'))
        if pid is None:
            pid = self.db.execute('INSERT INTO profiles(name,details,persona) VALUES (?,?,?)', (name.strip(), details, persona)).lastrowid
        else:
            self.db.execute('UPDATE profiles SET name=?,details=?,persona=? WHERE id=?', (name.strip(), details, persona, pid))
        self.db.commit()
        return pid
    def history(self, pid):
        return [dict(r) for r in self.db.execute('SELECT role,content FROM messages WHERE profile=? ORDER BY id', (pid,))]
    def add_message(self, pid, role, content):
        self.db.execute('INSERT INTO messages(profile,role,content) VALUES (?,?,?)', (pid, role, content))
        self.db.commit()
    def messages_for(self, profile, user_text):
        instructions = local_persona(self.get('persona'))
        instructions += tr('\nUser: ') + profile['name'] + tr('\nAbout the user: ') + profile['details'] + tr('\nUser preferences: ') + profile['persona']
        instructions += tr('\nYou may suggest lists and reminders in the chat, but cannot save items, schedule notifications or perform actions. Direct the user to Organizer to save items. Never claim to have performed an action you did not perform.')
        history = self.history(profile['id'])[-20:]
        # Bound context for small local models, retaining the most recent turns.
        selected, size = [], len(user_text)
        for msg in reversed(history):
            if size + len(msg['content']) > 12000:
                break
            selected.insert(0, msg)
            size += len(msg['content'])
        return [{'role': 'system', 'content': instructions}] + selected + [{'role': 'user', 'content': user_text}]
