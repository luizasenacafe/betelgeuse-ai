"""Local-only desktop control panel. No remote administration endpoint."""
import sys
import json
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'source'))
from PySide6.QtCore import QTimer, Qt
from PySide6.QtWidgets import QApplication, QWidget, QVBoxLayout, QHBoxLayout, QLineEdit, QListWidget, QListWidgetItem, QInputDialog, QMessageBox, QDialog, QCheckBox
from aurora import label,button,icon,language_picker
from PySide6.QtCore import QSettings
import languages
from languages import tr, server_message
from visuals import STYLE
from storage import Keys,read_config,data_dir
import manage

class Panel(QWidget):
    def __init__(self):
        super().__init__(); self.keys=Keys()
        self.settings = QSettings('Betelgeuse', 'ServerPanel')
        languages.select(self.settings.value('language'))
        self.outer = QVBoxLayout(self)
        self.outer.setContentsMargins(0, 0, 0, 0)
        self.build_ui()
        self.timer=QTimer(self); self.timer.timeout.connect(self.refresh); self.timer.start(2000)

    def change_language(self, code):
        self.settings.setValue('language', code)
        languages.select(code)
        old = self.outer.takeAt(0).widget()
        old.hide()
        old.deleteLater()
        self.build_ui()

    def build_ui(self):
        self.setWindowTitle(tr('Betelgeuse A.I. • Server panel')); self.setWindowIcon(icon()); self.resize(740,710); self.setStyleSheet('Panel {background:#100e19;}')
        body = QWidget(); self.outer.addWidget(body)
        lay=QVBoxLayout(body); lay.addWidget(language_picker(self.change_language)); lay.setContentsMargins(30,25,30,25); lay.setSpacing(14)
        lay.addWidget(label(tr('BETELGEUSE  /  SERVER PANEL'),'eyebrow')); lay.addWidget(label(tr('Your server.'),'title'))
        lay.addWidget(label(tr('The model runs on this PC. Others connect through the internet.'),'muted'))
        self.state=label(tr('Checking…'),'badge'); lay.addWidget(self.state)
        row=QHBoxLayout(); self.start_btn=button(tr('Start API + HTTPS'),self.start_server,True); row.addWidget(self.start_btn); row.addWidget(button(tr('Stop server'),manage.stop)); row.addWidget(button(tr('Refresh address'),self.refresh)); lay.addLayout(row)
        lay.addWidget(label(tr('BETELGEUSE SERVER ADDRESS'),'eyebrow'))
        self.url=QLineEdit(); self.url.setReadOnly(True); self.url.setPlaceholderText(tr('The address will appear when the tunnel is ready.')); lay.addWidget(self.url)
        lay.addWidget(button(tr('Copy address'),lambda:QApplication.clipboard().setText(self.url.text())))
        lay.addWidget(label(tr('This temporary address can change on restart. Each person also needs a key.'),'muted'))
        self.startup=QCheckBox(tr('Start automatically when I sign in to Windows')); self.startup.setChecked(manage.startup_path().exists()); self.startup.toggled.connect(self.change_startup); lay.addWidget(self.startup)
        lay.addWidget(label(tr('PEOPLE WITH ACCESS'),'eyebrow')); self.list=QListWidget(); lay.addWidget(self.list,1)
        row=QHBoxLayout(); row.addWidget(button(tr('+ Create access'),self.add_key,True)); row.addWidget(button(tr('Revoke selected'),self.revoke)); lay.addLayout(row)
        lay.addWidget(label(tr('While running, the server asks Windows to stay awake. The screen may turn off. Shutdown, power loss or network outages interrupt service.'),'muted'))
        lay.addWidget(label(tr('Keep LM Studio running on 127.0.0.1:1234. Profiles and histories stay on each client. HTTPS traffic passes through Cloudflare.'),'muted'))
        self.refresh_keys(); self.refresh()
    def start_server(self):
        manage.start(True); self.state.setText(tr('◌  Starting API and HTTPS tunnel…')); self.url.setText(tr('Waiting for the secure address…')); QTimer.singleShot(3500,self.refresh)
    def refresh(self):
        state=manage.status(); self.state.setText(('●  ' if state.get('api') else '○  ')+server_message(state.get('message',tr('Server stopped.'))))
        self.url.setText(state.get('https_url','')+'/v1' if state.get('https_url') else (tr('Waiting for the HTTPS tunnel…') if state.get('running') else ''))
    def refresh_keys(self):
        self.list.clear()
        for kid,name,created,active in self.keys.list():
            item=QListWidgetItem(name+(tr('  •  active') if active else tr('  •  revoked'))); item.setData(Qt.ItemDataRole.UserRole,kid); self.list.addItem(item)
    def add_key(self):
        name,ok=QInputDialog.getText(self,tr('New access'),tr('Person or device name:'))
        if not ok: return
        try: kid,key=self.keys.issue(name)
        except ValueError as exc: QMessageBox.information(self,tr('New access'),server_message(str(exc))); return
        self.refresh_keys(); dialog=QDialog(self); dialog.setWindowTitle(tr('Access created')); dialog.resize(600,290); lay=QVBoxLayout(dialog)
        lay.addWidget(label(tr('Key for ')+name,'sectionTitle')); lay.addWidget(label(tr('Copy the key now and give it only to the intended recipient. The server saves a verifier and cannot display the key again.'),'muted'))
        field=QLineEdit(key); field.setReadOnly(True); lay.addWidget(field); lay.addWidget(button(tr('Copy key'),lambda:QApplication.clipboard().setText(key),True))
        lay.addWidget(label(tr('In Betelgeuse, open Settings, enter the address and access token, find models and save.'),'muted')); lay.addWidget(button(tr('Done'),dialog.accept)); dialog.exec()
    def revoke(self):
        item=self.list.currentItem()
        if item: self.keys.revoke(item.data(Qt.ItemDataRole.UserRole)); self.refresh_keys()
    def change_startup(self,enabled):
        try: manage.set_startup(enabled)
        except OSError as exc: QMessageBox.information(self,tr('Startup'),str(exc)); self.startup.blockSignals(True); self.startup.setChecked(not enabled); self.startup.blockSignals(False)

if __name__=='__main__':
    app=QApplication(sys.argv); app.setStyleSheet(STYLE); p=Panel(); p.show(); sys.exit(app.exec())
