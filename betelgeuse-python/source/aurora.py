import os
import sys
import html
from pathlib import Path
from datetime import datetime

from PySide6.QtCore import Qt, QThread, Signal, QTimer, QDateTime, QSize
from PySide6.QtGui import QColor, QIcon, QPainter, QPixmap, QPen
from PySide6.QtWidgets import (QApplication, QMainWindow, QWidget, QVBoxLayout, QHBoxLayout,
    QLabel, QPushButton, QComboBox, QTextEdit, QTextBrowser, QLineEdit, QStackedWidget,
    QFormLayout, QDialog, QDialogButtonBox, QMessageBox, QListWidget, QListWidgetItem,
    QDateTimeEdit, QSystemTrayIcon, QFrame, QScrollArea, QCheckBox, QSizePolicy)
import languages
from languages import tr
from core import Store, local_persona, normalize_url, request_api
from visuals import AmbientHero, SuggestionCard, FadeStack, line_icon, ConversationView, AuroraCombo, GalaxyBackdrop

from visuals import STYLE

def icon():
    pix = QPixmap(256, 256)
    pix.fill(Qt.GlobalColor.transparent)
    p = QPainter(pix)
    p.setRenderHint(QPainter.RenderHint.Antialiasing)
    p.setBrush(QColor('#9d3f43')); p.setPen(Qt.PenStyle.NoPen)
    p.drawRoundedRect(8, 8, 240, 240, 62, 62)
    p.setPen(QPen(QColor('#fff0df'), 17, Qt.PenStyle.SolidLine, Qt.PenCapStyle.RoundCap, Qt.PenJoinStyle.RoundJoin))
    p.drawRoundedRect(64, 58, 72, 140, 32, 32); p.drawArc(82, 58, 92, 72, -90*16, 180*16); p.drawArc(82, 126, 92, 72, -90*16, 180*16)
    p.setPen(QPen(QColor('#ffb78f'), 7, Qt.PenStyle.SolidLine, Qt.PenCapStyle.RoundCap))
    p.drawLine(187, 45, 187, 79); p.drawLine(171, 62, 203, 62)
    p.end()
    return QIcon(pix)

def label(text, kind=None):
    w = QLabel(text)
    w.setTextFormat(Qt.TextFormat.PlainText)
    w.setWordWrap(kind != 'eyebrow')
    if kind: w.setObjectName(kind)
    return w

def button(text, callback, primary=False):
    w = QPushButton(text)
    w.setCursor(Qt.CursorShape.PointingHandCursor)
    if primary: w.setObjectName('primary')
    w.clicked.connect(callback)
    return w

def language_picker(on_change):
    picker = AuroraCombo()
    picker.setAccessibleName('Language / Idioma')
    picker.addItem('English', 'en')
    picker.addItem('Português (BR)', 'pt-BR')
    picker.setCurrentIndex(picker.findData(languages.language))
    picker.currentIndexChanged.connect(lambda: on_change(picker.currentData()))
    return picker


class Worker(QThread):
    result = Signal(object)
    failure = Signal(str)
    def __init__(self, fn):
        super().__init__(); self.fn = fn
    def run(self):
        try: self.result.emit(self.fn())
        except Exception as exc: self.failure.emit(str(exc))

class ProfileDialog(QDialog):
    def __init__(self, parent, profile=None, first=False):
        super().__init__(parent)
        self.setWindowTitle(tr('Your AI space • Betelgeuse A.I.'))
        self.setMinimumWidth(600); self.resize(660, 710)
        lay = QVBoxLayout(self); lay.setContentsMargins(24,24,24,24); lay.setSpacing(12)
        hero = AmbientHero(tr('Your AI space\nstarts here.') if first else tr('Every conversation,\na new universe.'), tr('Create a profile to personalize chats with your local model.'), compact=True)
        hero.heading.setStyleSheet('font-size:27px; font-weight:650; color:#fbf4ff;')
        hero.setFixedHeight(190); hero.set_motion(parent.store.get('motion', '1') == '1'); lay.addWidget(hero)
        lay.addWidget(label(tr('01  /  GETTING TO KNOW YOU') if first else tr('PROFILE  /  CHAT PREFERENCES'), 'eyebrow'))
        lay.addWidget(label(tr('Start with your name and a few preferences. You can create multiple chat spaces.'), 'muted'))
        self.name = QLineEdit(profile['name'] if profile else '')
        self.name.setPlaceholderText(tr('What should we call you?')); self.name.setMaxLength(80)
        self.details = QTextEdit(); self.details.setFixedHeight(85)
        self.details.setPlaceholderText(tr('Background, interests and useful context for this space…'))
        self.persona = QTextEdit(); self.persona.setFixedHeight(75)
        self.persona.setPlaceholderText(tr('Example: Be concise, use simple examples and help me plan my day.'))
        if profile:
            self.details.setPlainText(profile['details']); self.persona.setPlainText(profile['persona'])
        for title, w in [(tr('Name'), self.name), (tr('About you'), self.details), (tr('How should the AI respond?'), self.persona)]:
            lay.addWidget(label(title)); lay.addWidget(w)
        self.error = label('', 'muted'); lay.addWidget(self.error)
        actions = QHBoxLayout(); actions.addWidget(button(tr('Not now'), self.reject)); actions.addStretch()
        actions.addWidget(button(tr('Create my space  ↗') if first else tr('Save profile  ↗'), self.validate, True)); lay.addLayout(actions)
    def validate(self):
        if not self.name.text().strip(): self.error.setText(tr('Enter a name to continue.')); return
        if len(self.details.toPlainText()) + len(self.persona.toPlainText()) > 6000:
            self.error.setText(tr('Keep your profile information within 6,000 characters.')); return
        self.accept()

class TutorialDialog(QDialog):
    def __init__(self, parent):
        super().__init__(parent)
        self.setWindowTitle(tr('Getting started • Betelgeuse A.I.'))
        self.setMinimumWidth(720); self.resize(760, 620)
        lay = QVBoxLayout(self); lay.setContentsMargins(24,24,24,24); lay.setSpacing(14)
        hero = AmbientHero(tr('Local AI.\nMore control.'), tr('Betelgeuse connects you to models on your computer or your own server.'), compact=True)
        hero.setFixedHeight(180); hero.set_motion(parent.store.get('motion', '1') == '1'); lay.addWidget(hero)
        lay.addWidget(label(tr('GETTING STARTED  /  3 STEPS'), 'eyebrow'))
        lay.addWidget(label(tr('You control the model, the server and your data.'), 'muted'))
        steps = [
            ('01', tr('Download a model'), tr('Open LM Studio and load a compatible model. Betelgeuse uses the model available there.')),
            ('02', tr('Connect the server'), tr('In Settings, use http://localhost:1234/v1 for this PC or your server’s HTTPS address. Test the connection and select a model.')),
            ('03', tr('Keep your chats private'), tr('Messages go only to the selected endpoint. Betelgeuse works without sending prompts to a hosted AI service.')),
        ]
        for n, title, body in steps:
            card, cl = parent.card(title, body) if hasattr(parent, 'card') else (QFrame(), QVBoxLayout())
            card.setObjectName('card'); badge = label(n, 'badge'); cl.insertWidget(0, badge); lay.addWidget(card)
        actions=QHBoxLayout(); self.language = language_picker(lambda code: self.done(3)); actions.addWidget(self.language); actions.addStretch(); actions.addWidget(button(tr('Open settings'), self.open_settings)); actions.addWidget(button(tr('Start chatting  ↗'), self.accept, True)); lay.addLayout(actions)
    def open_settings(self):
        self.done(2)

class Composer(QTextEdit):
    submitted = Signal()
    def keyPressEvent(self, event):
        if event.key() in (Qt.Key.Key_Return, Qt.Key.Key_Enter) and not event.modifiers() & Qt.KeyboardModifier.ShiftModifier:
            self.submitted.emit(); return
        super().keyPressEvent(event)

class Aurora(QMainWindow):
    def __init__(self, store):
        super().__init__(); self.store = store; self.jobs = []; self.busy = False; self.token = ''; self.notified = set()
        self.resize(1240, 860); self.setMinimumSize(980, 720)
        languages.select(store.get('language'))
        self.build_ui()
        self.tray = QSystemTrayIcon(icon(), self); self.tray.setToolTip(tr('Betelgeuse A.I. • Reminders')); self.tray.show()
        self.timer = QTimer(self); self.timer.timeout.connect(self.check_reminders); self.timer.start(15000)
        QTimer.singleShot(120, self.first_run)

    def build_ui(self):
        self.setWindowTitle(tr('Betelgeuse A.I. • Local AI')); self.setWindowIcon(icon())
        root = GalaxyBackdrop(); self.setCentralWidget(root); self.galaxy=root; row = QHBoxLayout(root); row.setContentsMargins(0,0,0,0); row.setSpacing(0)
        side = QWidget(); side.setObjectName('sidebar'); side.setFixedWidth(240)
        nav = QVBoxLayout(side); nav.setContentsMargins(20,30,20,22); nav.setSpacing(10)
        nav.addWidget(label('✦ betelgeuse', 'brand')); nav.addWidget(label(tr('LOCAL AI  /  PRIVACY'), 'eyebrow')); nav.addSpacing(12)
        nav.addWidget(label(tr('YOUR UNIVERSE'), 'eyebrow'))
        self.stack = FadeStack(); self.nav_buttons=[]
        for i, (text, symbol) in enumerate([(tr('Local chat'), 'chat'), (tr('Organizer'), 'list'), (tr('Settings'), 'settings')]):
            btn = button('  '+text, lambda checked=False, idx=i: self.stack.setCurrentIndex(idx))
            btn.setObjectName('nav'); btn.setCheckable(True); btn.setIcon(line_icon(symbol)); btn.setIconSize(QSize(20,20)); self.nav_buttons.append(btn); nav.addWidget(btn)
        self.stack.currentChanged.connect(self.update_navigation)
        nav.addSpacing(12); nav.addWidget(label(tr('CHAT SPACES'), 'eyebrow'))
        profile_card = QFrame(); profile_card.setObjectName('card'); pl = QVBoxLayout(profile_card); pl.setContentsMargins(12,15,12,12); pl.setSpacing(9)
        self.avatar = label('A', 'avatar'); self.avatar.setFixedSize(38,38); self.avatar.setAlignment(Qt.AlignmentFlag.AlignCenter); pl.addWidget(self.avatar)
        self.profiles = AuroraCombo(); self.profiles.setAccessibleName(tr('Active profile')); self.profiles.currentIndexChanged.connect(self.profile_changed); pl.addWidget(self.profiles)
        self.edit_btn = button(tr('Customize space  ↗'), self.edit_profile); self.edit_btn.setObjectName('quiet'); pl.addWidget(self.edit_btn); nav.addWidget(profile_card)
        self.add_btn = button(tr('+  New space'), self.add_profile); self.add_btn.setObjectName('quiet'); nav.addWidget(self.add_btn)
        nav.addStretch()
        self.language = language_picker(self.change_language)
        nav.addWidget(self.language)
        note = QFrame(); note.setObjectName('card'); nl=QVBoxLayout(note); nl.setContentsMargins(15,17,15,17)
        nl.addWidget(label(tr('RUNS IN YOUR SPACE'), 'eyebrow')); nl.addWidget(label(tr('Your model.\nYour data.'), 'muted')); nav.addWidget(note); nav.addSpacing(8)
        nav.addWidget(label('BETELGEUSE  /  LOCAL FIRST', 'eyebrow'))
        row.addWidget(side); row.addWidget(self.stack, 1)
        self.make_chat(); self.make_organizer(); self.make_settings(); self.refresh_profiles(); self.apply_motion(); self.update_navigation(0)

    def change_language(self, code):
        if self.jobs:
            self.language.blockSignals(True)
            self.language.setCurrentIndex(self.language.findData(languages.language))
            self.language.blockSignals(False)
            return
        # Replace only translated widgets. Keep drafts, session credentials and identity.
        page, pid, kind = self.stack.currentIndex(), self.profiles.currentData(), self.kind.currentIndex()
        draft, note, due = self.composer.toPlainText(), self.item_title.text(), self.due.dateTime()
        persona = self.personality.toPlainText()
        server, key = self.server.text(), self.key.text()
        model = self.models.currentText()
        available = [self.models.itemText(i) for i in range(self.models.count())]
        self.store.set('language', code)
        languages.select(code)
        old = self.takeCentralWidget()
        old.hide()
        old.deleteLater()
        self.build_ui()
        self.refresh_profiles(pid)
        self.kind.setCurrentIndex(kind)
        self.composer.setPlainText(draft)
        self.item_title.setText(note)
        self.due.setDateTime(due)
        self.personality.setPlainText(local_persona(persona) if persona else '')
        self.server.setText(server)
        self.key.setText(key)
        self.models.clear()
        self.models.addItems(available)
        self.models.setCurrentText(model)
        self.stack.setCurrentIndex(page)
        self.tray.setToolTip(tr('Betelgeuse A.I. • Reminders'))

    def first_run(self):
        # Existing workspaces open directly; the guided tour is for a brand-new install.
        if not self.store.profiles() and self.store.get('tutorial_seen', '0') != '1':
            while True:
                d = TutorialDialog(self)
                result = d.exec()
                d.deleteLater()
                if result != 3:
                    break
                self.change_language(d.language.currentData())
            self.store.set('tutorial_seen', '1')
            if result == 2: self.stack.setCurrentIndex(2)
        if not self.store.profiles(): self.add_profile(first=True)

    def page(self, title, subtitle):
        w = QWidget(); w.setObjectName('page'); lay = QVBoxLayout(w); lay.setContentsMargins(30,25,30,22); lay.setSpacing(14)
        header=QHBoxLayout(); header.addWidget(label('BETELGEUSE  /  '+[tr('LOCAL CHAT'),tr('ORGANIZER'),tr('SETTINGS')][self.stack.count()], 'eyebrow')); header.addStretch()
        badge=label(tr('✦  Cloud optional'), 'badge'); header.addWidget(badge); lay.addLayout(header)
        lay.addWidget(label(title, 'title')); lay.addWidget(label(subtitle, 'muted')); self.stack.addWidget(w)
        return lay
    def update_navigation(self, index):
        for i, btn in enumerate(self.nav_buttons): btn.setChecked(i == index)
    def apply_motion(self):
        enabled = self.store.get('motion', '1') == '1'
        self.stack.set_motion(enabled)
        self.galaxy.set_motion(enabled)
        for hero in self.findChildren(AmbientHero): hero.set_motion(enabled)
    def card(self, title, subtitle=None):
        card=QFrame(); card.setObjectName('card'); layout=QVBoxLayout(card); layout.setContentsMargins(20,18,20,18); layout.setSpacing(12)
        layout.addWidget(label(title, 'sectionTitle'))
        if subtitle: layout.addWidget(label(subtitle, 'muted'))
        return card, layout
    def current(self):
        pid = self.profiles.currentData()
        return next((p for p in self.store.profiles() if p['id'] == pid), None)
    def refresh_profiles(self, pid=None):
        pid = pid or self.profiles.currentData(); self.profiles.blockSignals(True); self.profiles.clear()
        for p in self.store.profiles(): self.profiles.addItem(p['name'], p['id'])
        idx = self.profiles.findData(pid)
        if idx >= 0: self.profiles.setCurrentIndex(idx)
        self.profiles.blockSignals(False); self.profile_changed()
    def add_profile(self, checked=False, first=False):
        d = ProfileDialog(self, first=first)
        if d.exec():
            pid = self.store.save_profile(d.name.text(), d.details.toPlainText(), d.persona.toPlainText())
            self.refresh_profiles(pid)
    def edit_profile(self):
        p = self.current()
        if p is None: return
        d = ProfileDialog(self, p)
        if d.exec():
            self.store.save_profile(d.name.text(), d.details.toPlainText(), d.persona.toPlainText(), p['id']); self.refresh_profiles(p['id'])
    def profile_changed(self):
        p=self.current()
        self.avatar.setText(p['name'][:1].upper() if p else 'A')
        self.render_chat(); self.refresh_items()
    def make_chat(self):
        lay = self.page(tr('Your AI, in your space.'), tr('Load a model in LM Studio and start chatting on your computer.'))
        self.chat_area=QStackedWidget(); self.chat_area.setMinimumHeight(205)
        self.hero=AmbientHero(tr('Welcome to\nyour universe.'), tr('I’m Betelgeuse, an interface for local AI that gives you control over where your messages go.'))
        self.hero.setMinimumHeight(205)
        self.chat_area.addWidget(self.hero)
        self.chat = ConversationView(); self.chat_area.addWidget(self.chat); lay.addWidget(self.chat_area, 1)
        lead=QHBoxLayout(); lead.addWidget(label(tr('GET STARTED'), 'eyebrow')); lead.addStretch(); hint=label(tr('Pick an idea or write your own'), 'muted'); hint.setWordWrap(False); lead.addWidget(hint); lay.addLayout(lead)
        chips = QHBoxLayout()
        self.suggestions=[]
        for title, subtitle, symbol, text in [(tr('Choose a model'), tr('See what’s loaded.'), 'spark', tr('Which models are available, and which one suits my goal?')), (tr('Test connection'), tr('LM Studio or server.'), 'sun', tr('Explain how to check that my local server connection works.')), (tr('Understand privacy'), tr('Control your data.'), 'bag', tr('Explain where my message goes when I use local AI.'))]:
            card=SuggestionCard(title, subtitle, symbol, lambda checked=False, t=text: self.use_suggestion(t)); self.suggestions.append(card); chips.addWidget(card,1)
        lay.addLayout(chips)
        self.status = label(tr('○  Connect a model in Settings to get started.'), 'status'); lay.addWidget(self.status)
        box=QFrame(); box.setObjectName('composerCard'); compose=QVBoxLayout(box); compose.setContentsMargins(14,10,14,10); compose.setSpacing(5)
        self.composer = Composer(); self.composer.setObjectName('composer'); self.composer.setFixedHeight(60)
        self.composer.setPlaceholderText(tr('Ask your local model…')); self.composer.setAccessibleName(tr('Your message to Betelgeuse')); self.composer.submitted.connect(self.send); compose.addWidget(self.composer)
        bottom=QHBoxLayout(); hint=label(tr('✦  At your own pace.'), 'muted'); hint.setWordWrap(False); bottom.addWidget(hint); bottom.addStretch()
        self.send_btn = button(tr('Send  ↗'), self.send, True); bottom.addWidget(self.send_btn); compose.addLayout(bottom); lay.addWidget(box)
        lay.addWidget(label(tr('Enter to send  ·  Shift + Enter for a new line  ·  Check important information.'), 'muted'))
    def use_suggestion(self, text):
        if self.busy: return
        self.composer.setPlainText(text); self.composer.setFocus()
    def render_chat(self):
        p = self.current()
        history = self.store.history(p['id']) if p else []
        if not history:
            name = p['name'].split()[0] if p else ''
            name = name[:20] + '…' if len(name)>20 else name
            self.hero.heading.setText(tr('Hello, {name}.\nWhat shall we explore?').format(name=name) if name else tr('Local AI.\nMore control.'))
            self.hero.heading.setTextFormat(Qt.TextFormat.PlainText); self.chat_area.setCurrentIndex(0)
        else:
            self.chat_area.setCurrentIndex(1)
            self.chat.set_messages(history, p['name'])
        bar = self.chat.verticalScrollBar(); bar.setValue(bar.maximum())
    def launch(self, fn, success, failure, cleanup=None):
        self.language.setEnabled(False)
        job = Worker(fn); self.jobs.append(job)
        job.result.connect(success); job.failure.connect(failure)
        def finished():
            if cleanup: cleanup()
            self.jobs.remove(job); job.deleteLater()
            self.language.setEnabled(not self.jobs)
        job.finished.connect(finished); job.start()
    def set_busy(self, busy):
        self.busy = busy
        for w in [self.send_btn, self.profiles, self.edit_btn, self.add_btn, self.composer]: w.setEnabled(not busy)
        for w in self.suggestions: w.setEnabled(not busy)
        self.send_btn.setText(tr('Thinking…') if busy else tr('Send  ↗'))
    def send(self):
        if self.busy: return
        p = self.current(); text = self.composer.toPlainText().strip()
        if not p: self.add_profile(); return
        if not text: return
        if len(text) > 8000: self.status.setText(tr('Split your message into parts of up to 8,000 characters.')); return
        model = self.store.get('model')
        if not model:
            self.stack.setCurrentIndex(2); self.connection.setText(tr('Test the connection, select a model and save to get started.')); return
        base, token = self.store.get('server', 'http://localhost:1234/v1'), self.token
        payload = {'model': model, 'messages': self.store.messages_for(p, text), 'temperature': 0.7, 'max_tokens': 1200, 'stream': False}
        self.set_busy(True); self.status.setText(tr('Betelgeuse is thinking… The first answer may take longer.'))
        self.store.add_message(p['id'], 'user', text); self.composer.clear(); self.render_chat()
        def work():
            data = request_api(base, token, '/chat/completions', payload)
            content = data['choices'][0]['message'].get('content')
            if not isinstance(content, str) or not content.strip(): raise ValueError(tr('The model returned an empty response. Try again or choose another model.'))
            return content
        def done(content):
            self.store.add_message(p['id'], 'assistant', content); self.render_chat(); self.status.setText(tr('Reply received • chat saved on this computer.'))
        def failed(msg):
            # Remove the unanswered turn so retrying does not duplicate the context.
            self.store.db.execute('DELETE FROM messages WHERE id=(SELECT MAX(id) FROM messages WHERE profile=? AND role=?)', (p['id'], 'user')); self.store.db.commit()
            self.render_chat(); self.composer.setPlainText(text); self.status.setText(msg)
        self.launch(work, done, failed, lambda: self.set_busy(False))
    def make_settings(self):
        lay = self.page(tr('Your AI settings.'), tr('Choose the server, model and instructions for Betelgeuse.'))
        scroll=QScrollArea(); scroll.setWidgetResizable(True); content=QWidget(); content.setObjectName('page'); body=QVBoxLayout(content); body.setContentsMargins(0,0,5,0); body.setSpacing(16); scroll.setWidget(content); lay.addWidget(scroll,1)
        connection_card, connection_layout = self.card(tr('01  /  Connection'), tr('Use LM Studio on this PC or the private API on your server.')); body.addWidget(connection_card)
        form = QFormLayout(); form.setSpacing(14)
        self.server = QLineEdit(self.store.get('server', 'http://localhost:1234/v1'))
        self.key = QLineEdit(); self.key.setEchoMode(QLineEdit.EchoMode.Password); self.key.setPlaceholderText(tr('Optional • kept only while Betelgeuse is open'))
        self.models = AuroraCombo(); self.models.setEditable(True)
        if self.store.get('model'): self.models.addItem(self.store.get('model'))
        form.addRow(tr('Server address'), self.server); form.addRow(tr('Access token'), self.key); form.addRow(tr('Model'), self.models); connection_layout.addLayout(form)
        self.test_btn = button(tr('Test connection and find models  ↗'), self.test_connection); connection_layout.addWidget(self.test_btn)
        self.connection = label(tr('Use localhost for this PC or the HTTPS address of a trusted server.'), 'muted'); connection_layout.addWidget(self.connection)
        persona_card, persona_layout = self.card(tr('02  /  Personality'), tr('Set the default behavior for your model. Each space can have its own preferences.')); body.addWidget(persona_card)
        self.personality = QTextEdit(); self.personality.setMinimumHeight(100); self.personality.setMaximumHeight(150); self.personality.setPlainText(local_persona(self.store.get('persona'))); persona_layout.addWidget(self.personality)
        persona_layout.addWidget(label(tr('Changes apply to future messages. Set individual preferences in Customize space.'), 'muted'))
        look_card, look_layout=self.card(tr('03  /  Appearance')); body.addWidget(look_card)
        self.reduce_motion=QCheckBox(tr('Reduce motion and animations')); self.reduce_motion.setChecked(self.store.get('motion','1')=='0'); self.reduce_motion.toggled.connect(self.change_motion); look_layout.addWidget(self.reduce_motion)
        body.addWidget(label(tr('Data stays on this PC. The selected server receives the active profile and recent messages. Profiles do not have individual passwords.'), 'muted')); body.addStretch()
        footer=QHBoxLayout(); self.saved_note=label(tr('Save your preferences when ready.'), 'muted'); footer.addWidget(self.saved_note,1); footer.addWidget(button(tr('Save settings  ↗'), self.save_settings, True)); lay.addLayout(footer)
    def change_motion(self, reduced):
        self.store.set('motion', '0' if reduced else '1'); self.apply_motion()
    def test_connection(self):
        try: base = normalize_url(self.server.text())
        except ValueError as exc: self.connection.setText(str(exc)); return
        token = self.key.text().strip(); self.test_btn.setEnabled(False); self.connection.setText(tr('Looking for the server…'))
        def done(data):
            ids = [m['id'] for m in data.get('data', []) if isinstance(m.get('id'), str)]
            current = self.models.currentText(); self.models.clear(); self.models.addItems(ids)
            if current in ids: self.models.setCurrentText(current)
            self.connection.setText(tr('Connected! Select a chat model and save.') if ids else tr('Connected, but no models are available. Load a model in LM Studio and try again.'))
        self.launch(lambda: request_api(base, token, '/models'), done, self.connection.setText, lambda: self.test_btn.setEnabled(True))
    def save_settings(self):
        try: base = normalize_url(self.server.text())
        except ValueError as exc: self.connection.setText(str(exc)); return
        if len(self.personality.toPlainText()) > 6000: self.connection.setText(tr('Keep the personality within 6,000 characters.')); return
        self.store.set('server', base); self.store.set('model', self.models.currentText().strip())
        self.store.set('persona', self.personality.toPlainText().strip()); self.token = self.key.text().strip()
        self.connection.setText(tr('Settings saved. Your next messages will use these choices.')); self.status.setText(tr('Settings updated • ready to chat when the server is available.'))
        self.saved_note.setText(tr('✓  All changes saved.'))
    def make_organizer(self):
        lay = self.page(tr('Notes and reminders.'), tr('Keep track of ideas and reminders in this space.'))
        self.kind = AuroraCombo(); self.kind.addItems(['Notas locais', 'Lembretes'])  # Stable database values
        self.kind.currentIndexChanged.connect(self.refresh_items); self.kind.hide()
        tabs=QHBoxLayout(); self.kind_buttons=[]
        for i,title in enumerate([tr('Local notes'), tr('Reminders')]):
            btn=button(title, lambda checked=False, idx=i: self.kind.setCurrentIndex(idx)); btn.setObjectName('segment'); btn.setCheckable(True); self.kind_buttons.append(btn); tabs.addWidget(btn)
        tabs.addStretch(); self.item_count=label(tr('0 items'), 'badge'); tabs.addWidget(self.item_count); lay.addLayout(tabs)
        list_card=QFrame(); list_card.setObjectName('card'); ll=QVBoxLayout(list_card); ll.setContentsMargins(10,10,10,10)
        self.item_pages=QStackedWidget(); self.items = QListWidget(); self.items.itemChanged.connect(self.toggle_item); self.item_pages.addWidget(self.items)
        empty=QWidget(); el=QVBoxLayout(empty); el.setContentsMargins(30,25,30,25); el.addStretch(); glyph=label('✦'); glyph.setStyleSheet('color:#bd8bea; font-size:44px;'); glyph.setAlignment(Qt.AlignmentFlag.AlignCenter); el.addWidget(glyph)
        self.empty_title=label(tr('Start here.'), 'sectionTitle'); self.empty_title.setAlignment(Qt.AlignmentFlag.AlignCenter); el.addWidget(self.empty_title)
        self.empty_description=label(tr('Add your first item to the list.'), 'muted'); self.empty_description.setAlignment(Qt.AlignmentFlag.AlignCenter); el.addWidget(self.empty_description); el.addStretch(); self.item_pages.addWidget(empty); ll.addWidget(self.item_pages); lay.addWidget(list_card,1)
        entry, entry_layout=self.card(tr('What would you like to remember?')); lay.addWidget(entry)
        self.item_title = QLineEdit(); self.item_title.setPlaceholderText(tr('Example: an idea, an experiment or a note…')); self.item_title.setMaxLength(300); self.item_title.returnPressed.connect(self.add_item); entry_layout.addWidget(self.item_title)
        self.due = QDateTimeEdit(QDateTime.currentDateTime().addSecs(3600)); self.due.setCalendarPopup(True); self.due.setDisplayFormat('dd/MM/yyyy HH:mm' if languages.language == 'pt-BR' else 'yyyy-MM-dd HH:mm'); entry_layout.addWidget(self.due)
        row = QHBoxLayout(); self.remove_btn=button(tr('Remove selected'), self.remove_item); self.remove_btn.setObjectName('quiet'); row.addWidget(self.remove_btn); row.addStretch(); row.addWidget(button(tr('Add to list  +'), self.add_item, True)); entry_layout.addLayout(row)
        self.reminder_note = label(tr('Check off items when finished. Keep Betelgeuse open and your computer awake to receive reminders.'), 'muted'); lay.addWidget(self.reminder_note)
    def refresh_items(self):
        if not hasattr(self, 'items'): return
        self.due.setVisible(self.kind.currentIndex() == 1); self.items.blockSignals(True); self.items.clear(); p = self.current()
        if p:
            for r in self.store.db.execute('SELECT * FROM items WHERE profile=? AND kind=? ORDER BY done,id', (p['id'], self.kind.currentText())):
                suffix = '  •  ' + datetime.fromisoformat(r['due']).strftime('%d/%m %H:%M' if languages.language == 'pt-BR' else '%m-%d %H:%M') if r['due'] else ''
                item = QListWidgetItem(r['title'] + suffix); item.setData(Qt.ItemDataRole.UserRole, r['id'])
                item.setFlags(item.flags() | Qt.ItemFlag.ItemIsUserCheckable); item.setCheckState(Qt.CheckState.Checked if r['done'] else Qt.CheckState.Unchecked)
                font=item.font(); font.setStrikeOut(bool(r['done'])); item.setFont(font); self.items.addItem(item)
        self.items.blockSignals(False)
        self.item_pages.setCurrentIndex(0 if self.items.count() else 1)
        self.update_item_count()
        self.remove_btn.setEnabled(self.items.count()>0)
        for i, btn in enumerate(self.kind_buttons): btn.setChecked(i==self.kind.currentIndex())
        self.item_title.setPlaceholderText(tr('Example: water the plants or take a break…') if self.kind.currentIndex() else tr('Example: an idea, an experiment or a note…'))
        self.empty_title.setText(tr('Make room for a reminder.') if self.kind.currentIndex() else tr('Keep your ideas together.'))
        self.empty_description.setText(tr('Add a reminder and choose when to be notified.') if self.kind.currentIndex() else tr('Add a local note so you can pick up where you left off.'))
    def update_item_count(self):
        total=self.items.count(); done=sum(self.items.item(i).checkState()==Qt.CheckState.Checked for i in range(total))
        self.item_count.setText(tr('{done} of {total} completed').format(done=done, total=total) if total else tr('No items yet'))
    def add_item(self):
        p = self.current(); title = self.item_title.text().strip()
        if not p: self.add_profile(); return
        if not title: return
        due = self.due.dateTime().toPython().isoformat(timespec='seconds') if self.kind.currentIndex() else None
        if due and datetime.fromisoformat(due) <= datetime.now():
            QMessageBox.information(self, tr('Reminder time'), tr('Choose a time in the future.')); return
        self.store.db.execute('INSERT INTO items(profile,kind,title,due) VALUES (?,?,?,?)', (p['id'], self.kind.currentText(), title, due)); self.store.db.commit(); self.item_title.clear(); self.refresh_items()
    def toggle_item(self, item):
        self.store.db.execute('UPDATE items SET done=? WHERE id=?', (int(item.checkState() == Qt.CheckState.Checked), item.data(Qt.ItemDataRole.UserRole))); self.store.db.commit()
        self.items.blockSignals(True)
        font=item.font(); font.setStrikeOut(item.checkState()==Qt.CheckState.Checked); item.setFont(font)
        self.items.blockSignals(False)
        self.update_item_count()
    def remove_item(self):
        item = self.items.currentItem()
        if item:
            self.store.db.execute('DELETE FROM items WHERE id=?', (item.data(Qt.ItemDataRole.UserRole),)); self.store.db.commit(); self.refresh_items()
    def check_reminders(self):
        rows = self.store.db.execute('SELECT items.*,profiles.name FROM items JOIN profiles ON profiles.id=items.profile WHERE done=0 AND due IS NOT NULL AND due<=?', (datetime.now().isoformat(timespec='seconds'),)).fetchall()
        fresh = [r for r in rows if r['id'] not in self.notified]
        if not fresh: return
        self.notified.update(r['id'] for r in fresh)
        text = '\n'.join(f"{r['name']}: {r['title']}" for r in fresh)
        self.tray.showMessage(tr('Betelgeuse A.I. • Reminder'), text, QSystemTrayIcon.MessageIcon.Information, 10000)
        box = QMessageBox(self); box.setWindowTitle(tr('Betelgeuse A.I. • Your reminders')); box.setText(text); box.setInformativeText(tr('Mark it as done in Organizer when finished.')); box.setAttribute(Qt.WidgetAttribute.WA_DeleteOnClose); box.open()
    def closeEvent(self, event):
        if self.jobs:
            QMessageBox.information(self, tr('Connection in progress'), tr('Wait for a reply or for the connection to time out before closing.')); event.ignore(); return
        self.tray.hide(); event.accept()

def main():
    app = QApplication(sys.argv); app.setApplicationName('Betelgeuse A.I.'); app.setStyleSheet(STYLE); app.setWindowIcon(icon())
    folder = Path(os.environ.get('AURORA_DATA_DIR') or Path(os.environ.get('LOCALAPPDATA', str(Path.home()))) / 'AuroraAI')
    window = Aurora(Store(folder / 'aurora.db')); window.show()
    if '--smoke-test' in sys.argv:
        QTimer.singleShot(1500, app.quit)
    sys.exit(app.exec())

if __name__ == '__main__': main()
