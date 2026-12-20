"""EDCA 手机端扫码配对二维码生成器（电脑端运行）."""
import json
import socket
import subprocess
import sys
import tkinter as tk
from pathlib import Path
from tkinter import messagebox, ttk

from PIL import ImageTk
import qrcode

DESKTOP_DIR = Path(r"D:\EDCA_Desktop_Release\edca_desktop")
SECRET_FILE = Path(r"D:\EDCA_Desktop_Data\config\ipc_secret.bin")
DEFAULT_PORT = 47821


def read_token() -> str:
    try:
        sys.path.insert(0, str(DESKTOP_DIR))
        from core.auth import read_ipc_secret  # type: ignore

        return str(read_ipc_secret(SECRET_FILE) or "").strip()
    except Exception:
        return ""


def detect_urls() -> list[tuple[str, str]]:
    found: list[tuple[str, str]] = []
    try:
        out = subprocess.check_output(
            [
                "powershell",
                "-NoProfile",
                "-Command",
                "Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } | ForEach-Object { \"$($_.InterfaceAlias)|$($_.IPAddress)\" }",
            ],
            text=True,
            encoding="utf-8",
            errors="ignore",
            timeout=5,
        )
        for line in out.splitlines():
            line = line.strip()
            if "|" not in line:
                continue
            alias, ip = line.split("|", 1)
            alias = alias.strip()
            ip = ip.strip()
            if ip.startswith("100.") or "tailscale" in alias.lower():
                found.insert(0, (f"Tailscale（推荐） {ip}", f"http://{ip}:{DEFAULT_PORT}"))
            elif ip.startswith(("192.168.", "10.", "172.")):
                found.append((f"局域网 {alias} {ip}", f"http://{ip}:{DEFAULT_PORT}"))
    except Exception:
        pass

    if not found:
        try:
            s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            s.connect(("8.8.8.8", 80))
            ip = s.getsockname()[0]
            s.close()
            found.append((f"本机局域网 {ip}", f"http://{ip}:{DEFAULT_PORT}"))
        except Exception:
            found.append(("自定义地址", f"http://127.0.0.1:{DEFAULT_PORT}"))
    return found


class QrPairingApp:
    def __init__(self, root: tk.Tk) -> None:
        self.root = root
        self.root.title("EDCA 手机扫码连接")
        self.root.geometry("460x600")
        self.root.configure(bg="#0A0E17")
        self.root.resizable(False, False)

        self.token = read_token()
        self.presets = detect_urls()
        self.photo_ref = None

        style = ttk.Style()
        style.theme_use("clam")
        style.configure("TCombobox", fieldbackground="#111827", background="#161F30", foreground="#EBF1FA")

        header = tk.Label(
            root,
            text="EDCA 手机扫码配对",
            font=("Microsoft YaHei UI", 16, "bold"),
            fg="#EBF1FA",
            bg="#0A0E17",
        )
        header.pack(pady=(18, 4))

        sub = tk.Label(
            root,
            text="打开手机/平板 EDCA →「云端连接」→「扫描电脑二维码」",
            font=("Microsoft YaHei UI", 9),
            fg="#9BA8BF",
            bg="#0A0E17",
        )
        sub.pack(pady=(0, 12))

        form = tk.Frame(root, bg="#0E1420", padx=14, pady=12, highlightbackground="#233044", highlightthickness=1)
        form.pack(fill="x", padx=20)

        tk.Label(form, text="快捷选择地址：", fg="#9BA8BF", bg="#0E1420", font=("Microsoft YaHei UI", 9)).pack(anchor="w")
        self.preset_var = tk.StringVar(value=self.presets[0][0])
        self.preset_box = ttk.Combobox(
            form,
            textvariable=self.preset_var,
            values=[p[0] for p in self.presets],
            state="readonly",
        )
        self.preset_box.pack(fill="x", pady=(3, 8))
        self.preset_box.bind("<<ComboboxSelected>>", self._on_preset)

        tk.Label(form, text="连接地址（可改为云服务器 HTTPS 地址）：", fg="#9BA8BF", bg="#0E1420", font=("Microsoft YaHei UI", 9)).pack(anchor="w")
        self.url_var = tk.StringVar(value=self.presets[0][1])
        url_entry = tk.Entry(
            form,
            textvariable=self.url_var,
            bg="#0A0E17",
            fg="#EBF1FA",
            insertbackground="#5EEAD4",
            relief="flat",
            highlightbackground="#2A3950",
            highlightthickness=1,
            font=("Consolas", 10),
        )
        url_entry.pack(fill="x", ipady=5, pady=(3, 8))

        tk.Label(form, text="网关 Bearer Token（可选）：", fg="#9BA8BF", bg="#0E1420", font=("Microsoft YaHei UI", 9)).pack(anchor="w")
        self.bearer_var = tk.StringVar(value="")
        bearer_entry = tk.Entry(
            form,
            textvariable=self.bearer_var,
            bg="#0A0E17",
            fg="#EBF1FA",
            insertbackground="#5EEAD4",
            relief="flat",
            highlightbackground="#2A3950",
            highlightthickness=1,
            font=("Consolas", 10),
        )
        bearer_entry.pack(fill="x", ipady=5, pady=(3, 8))

        refresh_btn = tk.Button(
            form,
            text="刷新二维码",
            command=self.render_qr,
            bg="#5EEAD4",
            fg="#071018",
            activebackground="#7CF2E0",
            relief="flat",
            font=("Microsoft YaHei UI", 10, "bold"),
            cursor="hand2",
            pady=5,
        )
        refresh_btn.pack(fill="x")

        self.qr_frame = tk.Frame(root, bg="#FFFFFF", padx=12, pady=12)
        self.qr_frame.pack(pady=16)
        self.qr_label = tk.Label(self.qr_frame, bg="#FFFFFF")
        self.qr_label.pack()

        status_text = (
            f"已自动读取本机 EDCA 访问令牌（长度 {len(self.token)}）"
            if self.token
            else "未读取到 ipc_secret.bin（请确认电脑端 EDCA 已初始化）"
        )
        self.status_label = tk.Label(
            root,
            text=status_text,
            fg="#4ADE80" if self.token else "#FBBF24",
            bg="#0A0E17",
            font=("Microsoft YaHei UI", 9),
        )
        self.status_label.pack(pady=(0, 6))

        note = tk.Label(
            root,
            text="提示：二维码内含访问令牌，请勿公开截图分享。",
            fg="#64738C",
            bg="#0A0E17",
            font=("Microsoft YaHei UI", 8),
        )
        note.pack()

        self.render_qr()

    def _on_preset(self, _event=None) -> None:
        sel = self.preset_var.get()
        for label, url in self.presets:
            if label == sel:
                self.url_var.set(url)
                self.render_qr()
                return

    def render_qr(self) -> None:
        url = self.url_var.get().strip().rstrip("/")
        if not url:
            messagebox.showwarning("提示", "请先填写连接地址")
            return
        payload = {"url": url, "token": self.token}
        bearer = self.bearer_var.get().strip()
        if bearer:
            payload["bearer"] = bearer
        data = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
        qr = qrcode.QRCode(border=1, box_size=8, error_correction=qrcode.constants.ERROR_CORRECT_M)
        qr.add_data(data)
        qr.make(fit=True)
        img = qr.make_image(fill_color="#071018", back_color="#FFFFFF").convert("RGB").resize((240, 240))
        self.photo_ref = ImageTk.PhotoImage(img)
        self.qr_label.configure(image=self.photo_ref)


if __name__ == "__main__":
    root = tk.Tk()
    QrPairingApp(root)
    root.mainloop()
