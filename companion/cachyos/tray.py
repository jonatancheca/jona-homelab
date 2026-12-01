#!/usr/bin/python -I
import json
import re
import sys
import zipfile
from pathlib import Path

from PySide6.QtCore import QObject, QProcess, QProcessEnvironment, Qt, QTimer, QUrl, Slot
from PySide6.QtDBus import QDBusConnection, QDBusInterface
from PySide6.QtGui import QIcon
from PySide6.QtNetwork import QNetworkAccessManager, QNetworkProxy, QNetworkRequest
from PySide6.QtWidgets import (
    QApplication, QDialog, QDialogButtonBox, QFileDialog, QLabel, QMenu, QMessageBox, QPlainTextEdit, QPushButton,
    QSystemTrayIcon, QVBoxLayout, QWidget,
)

TITLE = "Jona Homelab Companion"
BUS = "org.jonahomelab.CompanionTray"
BINARY = "/usr/bin/jona-homelab-companion"


class RecentLogsDialog(QDialog):
    def __init__(self, parent):
        super().__init__(parent)
        self.setWindowTitle("Registros recientes del servicio")
        self.resize(800, 440)
        layout = QVBoxLayout(self)
        self.entries = QPlainTextEdit(self)
        self.entries.setReadOnly(True)
        layout.addWidget(self.entries)
        self.status = QLabel(self)
        self.status.setWordWrap(True)
        self.status.setTextFormat(Qt.TextFormat.PlainText)
        layout.addWidget(self.status)
        buttons = QDialogButtonBox(QDialogButtonBox.StandardButton.Close)
        self.reload = buttons.addButton("Actualizar", QDialogButtonBox.ButtonRole.ActionRole)
        self.reload.clicked.connect(self.refresh)
        buttons.rejected.connect(self.reject)
        layout.addWidget(buttons)
        self.reader = QProcess(self)
        environment = QProcessEnvironment.systemEnvironment()
        environment.insert("LC_ALL", "C")
        self.reader.setProcessEnvironment(environment)
        self.reader.finished.connect(self.read_finished)
        self.reader.errorOccurred.connect(self.read_error)
        self.finished.connect(self.stop_reading)
        self.elevated = False

    def refresh(self):
        self.read_journal(False)

    def read_journal(self, elevated):
        self.elevated = elevated
        self.reload.setEnabled(False)
        self.status.setText("Esperando autorización…" if elevated else "Leyendo registros…")
        program = "/usr/bin/journalctl"
        args = ["--system", "--no-pager", "-u", "jona-homelab-companion.service", "-n", "100", "-o", "short-iso"]
        if elevated:
            args.insert(0, program)
            program = "/usr/bin/pkexec"
        self.reader.start(program, args)

    def read_finished(self, code, exit_status):
        output = bytes(self.reader.readAllStandardOutput()).decode(errors="replace").rstrip()
        error = bytes(self.reader.readAllStandardError()).decode(errors="replace").strip()
        if not self.isVisible():
            return
        if not self.elevated and any(hint in error.lower() for hint in
                                     ("insufficient permissions", "permission denied", "not seeing messages from")):
            self.read_journal(True)
            return
        self.reload.setEnabled(True)
        if code != 0 or exit_status == QProcess.ExitStatus.CrashExit:
            if self.elevated and code in (126, 127):
                self.status.setText("No se ha autorizado la lectura del diario.")
            else:
                self.status.setText(error or "No se pudo leer el diario del servicio.")
            return
        empty = not output or output == "-- No entries --"
        self.entries.setPlainText("" if empty else output)
        scroll = self.entries.verticalScrollBar()
        scroll.setValue(scroll.maximum())
        self.status.setText("Todavía no hay entradas del servicio." if empty else "")

    def read_error(self, error):
        if error == QProcess.ProcessError.FailedToStart:
            self.status.setText("No se pudo abrir el lector del diario: " + self.reader.errorString())
            self.reload.setEnabled(True)

    def stop_reading(self):
        if self.reader.state() != QProcess.ProcessState.NotRunning:
            self.reader.close()


class Window(QWidget):
    def __init__(self):
        super().__init__()
        self.setWindowTitle(TITLE)
        self.process = None
        self.health_pending = False
        self.status = QLabel("Conectando con el servicio…")
        self.notice = QLabel()
        self.notice.setWordWrap(True)
        layout = QVBoxLayout(self)
        layout.addWidget(self.status)
        self.buttons = []
        for label, action in (("Copiar código de emparejado", "pair"),
                              ("Rotar código…", "rotate"), ("Guardar diagnóstico…", "diagnostics")):
            button = QPushButton(label)
            button.clicked.connect(lambda checked=False, name=action: self.run_action(name))
            self.buttons.append(button)
            layout.addWidget(button)
        logs = QPushButton("Ver registros")
        logs.clicked.connect(self.show_logs)
        layout.addWidget(logs)
        layout.addWidget(self.notice)
        self.logs = RecentLogsDialog(self)
        self.network = QNetworkAccessManager(self)
        self.network.setProxy(QNetworkProxy(QNetworkProxy.ProxyType.NoProxy))
        self.network.finished.connect(self.health_finished)
        self.timer = QTimer(self)
        self.timer.timeout.connect(self.refresh)
        self.timer.start(5000)
        self.refresh()

    def refresh(self):
        if self.health_pending:
            return
        req = QNetworkRequest(QUrl("http://127.0.0.1:47654/health"))
        req.setTransferTimeout(2000)
        req.setAttribute(QNetworkRequest.Attribute.RedirectPolicyAttribute,
                         QNetworkRequest.RedirectPolicy.ManualRedirectPolicy)
        self.health_pending = True
        self.network.get(req)

    def health_finished(self, reply):
        self.health_pending = False
        label = "Servicio desconectado"
        try:
            data = json.loads(bytes(reply.readAll()))
            if data.get("status") == "ok" and data.get("simulated") is False:
                label = f"Conectado · Companion {data.get('displayVersion', '')}"
                if data.get("lastServerCall"):
                    label += f"\nÚltima petición: {data['lastServerCall']}"
        except (ValueError, AttributeError):
            pass
        self.status.setText(label)
        reply.deleteLater()

    def show_logs(self):
        self.logs.open()
        if self.logs.reader.state() == QProcess.ProcessState.NotRunning:
            self.logs.refresh()

    def run_action(self, action):
        if self.process is not None:
            return
        if action == "rotate":
            answer = QMessageBox.question(self, TITLE, "El panel perderá acceso hasta que pegues el código nuevo. ¿Rotarlo?",
                                          QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.Cancel,
                                          QMessageBox.StandardButton.Cancel)
            if answer != QMessageBox.StandardButton.Yes:
                return
        destination = ""
        if action == "diagnostics":
            destination, _ = QFileDialog.getSaveFileName(self, "Guardar diagnóstico",
                str(Path.home() / "companion-diagnostico.zip"), "ZIP (*.zip)")
            if not destination:
                return
        self.notice.setText("Esperando autorización…")
        for button in self.buttons:
            button.setEnabled(False)
        proc = QProcess(self)
        self.process = proc
        proc.finished.connect(lambda code, status: self.finish(proc, code, action, destination))
        proc.errorOccurred.connect(lambda error: self.finish(proc, 1, action, destination)
                                   if error == QProcess.ProcessError.FailedToStart else None)
        proc.start("/usr/bin/pkexec", [BINARY, action])

    def finish(self, proc, code, action, destination):
        if self.process is not proc:
            return
        try:
            if code != 0:
                raise ValueError("Acción cancelada o servicio no disponible.")
            output = bytes(proc.readAllStandardOutput())
            if action == "diagnostics":
                with zipfile.ZipFile(destination, "w", zipfile.ZIP_DEFLATED) as archive:
                    archive.writestr("diagnostico.json", output)
                self.notice.setText(f"Diagnóstico guardado en {destination}")
            else:
                key = output.decode().strip()
                if not re.fullmatch(r"jhcp1_[A-Za-z0-9_-]{43}", key):
                    raise ValueError("Código inválido.")
                QApplication.clipboard().setText(key)
                self.notice.setText("Código copiado. Pégalo en el panel.")
        except (OSError, ValueError) as error:
            self.notice.setText(str(error))
        finally:
            self.process = None
            proc.deleteLater()
            for button in self.buttons:
                button.setEnabled(True)


class Controller(QObject):
    @Slot()
    def showWindow(self):
        window.showNormal()
        window.raise_()
        window.activateWindow()


if __name__ == "__main__":
    app = QApplication(sys.argv)
    app.setApplicationName(TITLE)
    app.setQuitOnLastWindowClosed(False)
    bus = QDBusConnection.sessionBus()
    silent = "--autostart" in sys.argv
    if bus.isConnected() and not bus.registerService(BUS):
        if not silent:
            QDBusInterface(BUS, "/Tray", "", bus).call("showWindow")
        sys.exit(0)
    window = Window()
    controller = Controller()
    bus.registerObject("/Tray", controller, QDBusConnection.RegisterOption.ExportAllSlots)
    icon = QIcon.fromTheme("network-server", QIcon.fromTheme("computer"))
    window.setWindowIcon(icon)
    tray = QSystemTrayIcon(icon)
    tray.setToolTip(TITLE)
    menu = QMenu()
    menu.addAction("Abrir Companion", controller.showWindow)
    menu.addAction("Salir de la bandeja", app.quit)
    tray.setContextMenu(menu)
    tray.activated.connect(lambda reason: controller.showWindow()
                           if reason == QSystemTrayIcon.ActivationReason.Trigger else None)
    tray.show()
    if not silent:
        controller.showWindow()
    sys.exit(app.exec())
