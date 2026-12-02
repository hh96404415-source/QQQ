#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
wr30u-enforce.py — Family OS 執法盒（Xiaomi WR30U / OpenWrt 24.10）

架構：推時間表（pull schedule, enforce locally）。
  - 每 sync_interval_sec 秒向 Firebase/GAS 拉一份「時間表」。
  - 每秒用「本機時鐘 vs 各裝置 expire_ms」自行判定 free/study（到期熔斷零延遲）。
  - study = 對該 MAC 套 AdGuard Home 過濾（擋 blocklist）；free = 清過濾。
  - 未綁定 MAC 一律 study（fail-closed）。

╔══════════════════════════════════════════════════════════════╗
║  設定拆分 + OTA（重要，別把秘密寫進這檔）                       ║
╠══════════════════════════════════════════════════════════════╣
║  1. 這檔會公開託管在 GitHub Pages（供 OTA 下載），所以           ║
║     device_token / fb_sched_key / adguard_pass 等秘密一律       ║
║     放本機 `/root/enforce-config.json`，這檔只留 CHANGE_ME。     ║
║  2. OTA：每次 sync 看時間表裡的 `enforce_version`，比本檔        ║
║     ENFORCE_VERSION 大 → 下載 `enforce_url` 的新腳本 →          ║
║     語法驗證 → 備份舊版 → 覆蓋 → 自我重啟。config.json 不動。    ║
║  3. 發布更新 = 改這檔+bump ENFORCE_VERSION → bump GAS 的          ║
║     ENFORCE_VERSION → build/push GitHub Pages → 跑               ║
║     fbPushAllSchedules（讓時間表帶上新版號）。                    ║
╚══════════════════════════════════════════════════════════════╝

用法：OpenWrt 上 `opkg update && opkg install python3-light`，
     把這檔放到 /root/、建 /root/enforce-config.json、用 procd init 開機自啟
     （procd 要設 respawn，萬一壞版崩潰才會自動拉起）。
"""

import base64
import json
import os
import socket
import sys
import time
import urllib.request
import urllib.error

# threading 是標準庫核心（python3-base 內含）；萬一精簡版缺了，綁定 server 就停用、執法不受影響
try:
    import threading
except ImportError:
    threading = None

# 讓 print 即時進 logread（procd 下 stdout 非 tty、預設 block buffer 會卡住看不見）
try:
    sys.stdout.reconfigure(line_buffering=True)
except Exception:
    pass

# ---- 本檔版本（每次發布 bump；OTA 拿雲端 enforce_version 跟它比）----
ENFORCE_VERSION = 12

# ---- 預設值（無 /root/enforce-config.json 時的佔位；真實值只在 config.json）----
_DEFAULTS = {
    "fb_sched_key": "CHANGE_ME",     # 例 k3f9a2c1d4b5e6f7089（Families.sched_key）
    "fb_base": "https://qqquest-2e36a-default-rtdb.asia-southeast1.firebasedatabase.app",
    "gas_url": "https://script.google.com/macros/s/AKfycbydbycnfQsKkirktxFhKOB9p847SlW3e7Jd8oudLykEgkh_zp4ATPde4XIc476JcWNl/exec",
    "device_token": "CHANGE_ME",     # GAS Devices 表這台的 device_token
    "family_id": 1,
    "adguard_user": "admin",
    "adguard_pass": "CHANGE_ME",
    "adguard_api": "http://127.0.0.1:3000/control",
}

CONFIG_PATH = "/root/enforce-config.json"
SELF_PATH = "/root/wr30u-enforce.py"

# ---- 限流（流量整形）設定 ----
# study 模式＝把「非白名單」的全部流量壓到龜速（App 藏 IP／DoH／QUIC 都躲不掉）。
# 白名單（game + 學習 + 通訊）全速；其餘（影音/遊戲）壓 THROTTLE_RATE_KBPS。
THROTTLE_IF = "br-lan"        # LAN 橋（DSA 標準名），DSA 下 br-lan egress = 孩子下載方向
THROTTLE_RATE_KBPS = 128      # 非白名單速率（128kbps ≈ 影片無限緩衝、文字勉強能開）
THROTTLE_TABLE = "inet fw4"   # OpenWrt 24.10 fw4 的 nftables 表
WHITELIST4 = "wl4"
WHITELIST6 = "wl6"
TSRC4 = "tsrc4"               # study 裝置來源 IP 集合（IPv4）
TSRC6 = "tsrc6"               # study 裝置來源 IP 集合（IPv6）
WHITELIST_TTL = 900           # 白名單 IP 每 15 分鐘重解析一次
NFT = "/usr/sbin/nft"         # 用絕對路徑（procd 的 PATH 可能不含 /usr/sbin）
TC = "/sbin/tc"
THROTTLE_ENABLED = False       # 暫時關閉限流（tc/nft 疑似把手機下載封包卡死，先關測 Roblox）


def _sh(cmd):
    """跑 shell 命令（不抓 stdout、錯誤忽略）。用 os.system 避免 subprocess 依賴。"""
    try:
        os.system(cmd + " 2>/dev/null")
    except Exception:
        pass


def _sh_out(cmd):
    """跑命令並回傳 stdout（寫暫存檔再讀，python3-light 可能沒 subprocess）。"""
    path = "/tmp/familyos-out.txt"
    try:
        os.system(cmd + " > " + path + " 2>/dev/null")
        with open(path, encoding="utf-8", errors="replace") as f:
            return f.read()
    except Exception:
        return ""


def load_config():
    cfg = dict(_DEFAULTS)
    try:
        with open(CONFIG_PATH, encoding="utf-8") as f:
            cfg.update(json.load(f))
    except (OSError, ValueError) as e:
        print("[config] 讀不到 %s（用預設佔位值）: %s" % (CONFIG_PATH, e))
    return cfg


CFG = load_config()
FB_SCHED_KEY = CFG["fb_sched_key"]
FB_BASE = CFG["fb_base"]
FB_SCHED_URL = FB_BASE + "/sched/v1/" + FB_SCHED_KEY + ".json"
GAS_URL = CFG["gas_url"]
DEVICE_TOKEN = CFG["device_token"]
FAMILY_ID = CFG["family_id"]
ADGUARD_API = CFG["adguard_api"]
ADGUARD_USER = CFG["adguard_user"]
ADGUARD_PASS = CFG["adguard_pass"]

STATE_FILE = "/tmp/familyos-schedule.json"


class Enforcer:
    def __init__(self):
        self.schedule = None
        self.synced_at = 0
        self.interval = 60
        self.last_rev = None
        self._applied = {}   # mac -> 目前套用狀態（free/study），避免重複 call API
        self._last_ota_try = 0.0
        # 限流狀態
        self._wl4 = set()        # 白名單 IPv4
        self._wl6 = set()        # 白名單 IPv6
        self._wl_at = 0.0        # 上次解析白名單 IP 的時間
        self._tsrc4 = set()      # 已套用的 study 裝置 IPv4（比對避免重複 nft 寫）
        self._tsrc6 = set()
        self._throttle_ready = False   # tc/nft 規則是否已建好（只建一次）

    # ---- 拉時間表 ----
    def sync(self):
        # 1) 先讀 Firebase（公開讀、沒有配額壓力，GAS 完全不用被叫）
        data = None
        try:
            req = urllib.request.Request(FB_SCHED_URL + "?t=%d" % int(time.time()), method="GET")
            with urllib.request.urlopen(req, timeout=8) as r:
                data = json.loads(r.read().decode("utf-8"))
        except (urllib.error.URLError, ValueError, OSError) as e:
            print("[sync] firebase failed:", e)
        if data and data.get("ok"):
            self._accept(data, src="firebase")
            self._maybe_ota(data)
            return True
        # 2) 備援：GAS poll
        body = json.dumps({
            "action": "poll",
            "device_token": DEVICE_TOKEN,
            "family_id": FAMILY_ID,
        }).encode("utf-8")
        req = urllib.request.Request(
            GAS_URL, data=body,
            headers={"Content-Type": "text/plain"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=15) as r:
                data = json.loads(r.read().decode("utf-8"))
        except (urllib.error.URLError, ValueError, OSError) as e:
            print("[sync] failed:", e)
            return False
        if not data.get("ok"):
            print("[sync] not ok:", data.get("error"))
            return False
        self._accept(data, src="gas")
        self._maybe_adopt_key(data)
        self._maybe_ota(data)
        return True

    def _maybe_adopt_key(self, data):
        """第一次用 GAS 備援時，自動學到這家的 sched_key，之後就直接讀 Firebase。"""
        global FB_SCHED_URL
        k = data.get("sched_key")
        if k and "CHANGE_ME" in FB_SCHED_URL:
            FB_SCHED_URL = FB_BASE + "/sched/v1/" + k + ".json"
            print("[sync] adopted sched_key ->", k)

    def _accept(self, data, src="?"):
        self.schedule = data
        self.synced_at = time.time()
        self.interval = max(30, int(data.get("sync_interval_sec", 60)))
        # 封印清單變了 → 下一輪重套
        if data.get("rev") != self.last_rev:
            self.last_rev = data.get("rev")
            self._applied = {}
        print("[sync] ok via %s rev=%s devices=%d" % (src, data.get("rev"), len(data.get("devices") or [])))

    # ---- OTA 自我更新 ----
    def _maybe_ota(self, data):
        """雲端 enforce_version 比本機新 → 下載新腳本 → 語法驗證 → 覆蓋 → 重啟。"""
        try:
            ver = int(data.get("enforce_version") or 0)
        except (TypeError, ValueError):
            return
        url = (data.get("enforce_url") or "").strip()
        if ver <= ENFORCE_VERSION or not url.startswith("http"):
            return
        # 節流：5 分鐘內只試一次，壞版別造成重啟迴圈（procd respawn 會救）
        if time.time() - self._last_ota_try < 300:
            return
        self._last_ota_try = time.time()
        print("[ota] 發現新版 %d > %d，從 %s 下載" % (ver, ENFORCE_VERSION, url))
        try:
            req = urllib.request.Request(url, method="GET", headers={"User-Agent": "wr30u-enforce-ota/1"})
            with urllib.request.urlopen(req, timeout=25) as r:
                raw = r.read()
        except (urllib.error.URLError, OSError) as e:
            print("[ota] 下載失敗（保留舊版）:", e)
            return
        if len(raw) < 200 or b"ENFORCE_VERSION" not in raw:
            print("[ota] 下載內容可疑（%d bytes、缺標記），放棄" % len(raw))
            return
        # 語法驗證（編譯失敗就別覆蓋，避免把盒子刷死）
        try:
            compile(raw.decode("utf-8", "replace"), "wr30u-enforce.py", "exec")
        except (SyntaxError, ValueError) as e:
            print("[ota] 新腳本語法錯誤，放棄:", e)
            return
        try:
            new_path = SELF_PATH + ".new"
            with open(new_path, "wb") as f:
                f.write(raw)
            os.chmod(new_path, 0o755)
            if os.path.exists(SELF_PATH):
                try:
                    os.replace(SELF_PATH, SELF_PATH + ".bak")
                except OSError:
                    pass
            os.replace(new_path, SELF_PATH)
        except OSError as e:
            print("[ota] 寫檔失敗（保留舊版）:", e)
            return
        print("[ota] 更新完成，2 秒後重啟")
        time.sleep(2)
        os.execv(sys.executable, [sys.executable] + sys.argv)

    # ---- 本機判定：某 MAC 現在該 free 還 study ----
    def mode_for(self, mac):
        mac = mac.lower()
        if not self.schedule:
            return "study"   # 沒拉到時間表 → 保守封鎖
        now_ms = int(time.time() * 1000)
        for d in self.schedule.get("devices", []):
            if (d.get("device_mac") or "").lower() == mac:
                return "free" if d.get("expire_ms", 0) > now_ms else "study"
        return "study"   # 未綁定 → fail-closed

    # ---- 在線裝置清單（OpenWrt /tmp/dhcp.leases：到期秒 MAC IP 主機名 clientid）----
    def online_devices(self):
        devs = []
        try:
            with open("/tmp/dhcp.leases") as f:
                for line in f:
                    parts = line.split()
                    if len(parts) >= 4:
                        devs.append({"mac": parts[1].lower(), "ip": parts[2]})
        except OSError:
            pass
        return devs

    # ---- IPv6 鄰居表 → {mac: [IPv6...]}（dhcp.leases 只有 IPv4，IPv6 下載會漏）----
    def _ipv6_map(self):
        out = _sh_out("ip -6 neigh show dev " + THROTTLE_IF)
        m = {}
        for line in out.splitlines():
            parts = line.split()
            # 格式：<ipv6> lladdr <mac> ref ... REACHABLE/STALE
            if len(parts) >= 3 and parts[1] == "lladdr":
                ip, mac = parts[0], parts[2].lower()
                if ":" in ip and not ip.startswith("fe80:"):
                    m.setdefault(mac, []).append(ip)
        return m

    # ---- AdGuard Home API（per-client 過濾開關）----
    def _ag_auth_header(self):
        raw = ("%s:%s" % (ADGUARD_USER, ADGUARD_PASS)).encode("utf-8")
        return {"Authorization": "Basic " + base64.b64encode(raw).decode("ascii"),
                "Content-Type": "application/json"}

    def _ag_call(self, method, path, payload=None):
        url = ADGUARD_API.rstrip("/") + path
        data = json.dumps(payload).encode("utf-8") if payload is not None else None
        req = urllib.request.Request(url, data=data,
                                     headers=self._ag_auth_header(), method=method)
        try:
            with urllib.request.urlopen(req, timeout=5) as r:
                raw = r.read().decode("utf-8").strip()
                # AdGuard 的 POST（/clients/update、/clients/add、/dns_config…）成功時回
                # 200 空 body，json.loads("") 會拋 Expecting value → 空 body 視為成功。
                return json.loads(raw) if raw else {}
        except Exception as e:
            print("[adguard] %s %s failed: %s" % (method, path, e))
            return None

    def _find_client(self, ident_list):
        resp = self._ag_call("GET", "/clients")
        if not resp:
            return None
        low = [str(x).lower() for x in ident_list]
        for c in (resp.get("clients") or []):
            ids = [str(i).lower() for i in (c.get("ids") or [])]
            if any(x in ids for x in low):
                return {"name": c.get("name") or ident_list[0], "auto": False}
        # auto_clients（ARP）只帶 ip、無 ids：用 ip 比對
        for c in (resp.get("auto_clients") or []):
            ip = str(c.get("ip") or "").lower()
            if ip and ip in low:
                return {"name": c.get("name") or "kid", "auto": True}
        return None

    def apply_filtering(self, mac, enabled, ip=None):
        mac_l = (mac or "").lower()
        ident = [mac_l] if mac_l else []
        if ip:
            ident.append(ip)
        if not ident:
            return
        found = self._find_client(ident)
        if found and not found["auto"]:
            # update 需要完整 clientJSON：name + ids + 開關（v0.107.80 拒收只帶開關的 data）
            data = {
                "name": found["name"],
                "ids": ident,
                "use_global_settings": False,
                "filtering_enabled": enabled,
            }
            self._ag_call("POST", "/clients/update",
                          {"name": found["name"], "data": data})
        else:
            name = "kid-" + (mac_l.replace(":", "")[-6:] if mac_l else str(ip))
            self._ag_call("POST", "/clients/add",
                          {"name": name, "ids": ident,
                           "filtering_enabled": enabled, "use_global_settings": False})

    # ---- 限流（流量整形）：study 裝置的非白名單流量壓到龜速 ----
    def _throttle_available(self):
        if not THROTTLE_ENABLED:
            return False
        try:
            return os.path.exists(NFT) and os.path.exists(TC)
        except Exception:
            return False

    def _resolve_allow(self):
        """把白名單域名解析成 IP 集合（IPv4/IPv6 分開）。"""
        ips4, ips6 = set(), set()
        for item in (self.schedule.get("allow") or []):
            # allow 可能是 dict {domain, category}（GAS resolveBlocklist）或純字串
            d = (item.get("domain") if isinstance(item, dict) else item) or ""
            d = str(d).strip().lower()
            if not d or d == "*":
                continue
            try:
                for info in socket.getaddrinfo(d, None, socket.AF_UNSPEC, socket.SOCK_STREAM):
                    ip = info[4][0]
                    (ips6 if ":" in ip else ips4).add(ip)
            except Exception:
                pass
        return ips4, ips6

    def _nft_replace(self, name, elems):
        _sh("%s flush set %s %s" % (NFT, THROTTLE_TABLE, name))
        if elems:
            # 用單引號包住 {}，否則 /bin/sh 會把 {} 當 compound command 吃掉
            _sh("%s add element %s %s '{ %s }'" % (NFT, THROTTLE_TABLE, name, ", ".join(sorted(elems))))

    def _throttle_setup(self):
        """建 nftables sets + mark 規則 + tc HTB（只跑一次，冪等）。"""
        for name, typ in ((WHITELIST4, "ipv4_addr"), (WHITELIST6, "ipv6_addr"),
                          (TSRC4, "ipv4_addr"), (TSRC6, "ipv6_addr")):
            # 用單引號包住 { type ...; }，否則 /bin/sh 把 {} 當 block、; 當分隔
            _sh("%s add set %s %s '{ type %s; }'" % (NFT, THROTTLE_TABLE, name, typ))
        # mark：目的=study 裝置 且 來源非白名單 → 0x20（forward 鏈，盒子自己 OUTPUT 不受影響）
        # tc HTB 在 br-lan egress＝下載方向，所以 mark「下載」(daddr@tsrc)，不是上傳(saddr@tsrc)
        _sh("%s insert rule %s forward ip daddr @%s ip saddr != @%s meta mark set 0x20"
            % (NFT, THROTTLE_TABLE, TSRC4, WHITELIST4))
        _sh("%s insert rule %s forward ip6 daddr @%s ip6 saddr != @%s meta mark set 0x20"
            % (NFT, THROTTLE_TABLE, TSRC6, WHITELIST6))
        # tc HTB：default=fast(1:10)，fwmark 0x20 → slow(1:20)
        _sh("%s qdisc del dev %s root" % (TC, THROTTLE_IF))
        _sh("%s qdisc add dev %s root handle 1: htb default 10" % (TC, THROTTLE_IF))
        _sh("%s class add dev %s parent 1: classid 1:10 htb rate 1000mbit" % (TC, THROTTLE_IF))
        _sh("%s class add dev %s parent 1: classid 1:20 htb rate %dkbit ceil %dkbit"
            % (TC, THROTTLE_IF, THROTTLE_RATE_KBPS, THROTTLE_RATE_KBPS))
        _sh("%s filter add dev %s parent 1: protocol ip handle 0x20 fw classid 1:20" % (TC, THROTTLE_IF))
        _sh("%s filter add dev %s parent 1: protocol ipv6 handle 0x20 fw classid 1:20" % (TC, THROTTLE_IF))

    def _throttle_tick(self, devices):
        """每秒：研究模式裝置→壓非白名單；全 free 或無 nft/tc→清空（不壓）。"""
        if not self._throttle_available():
            return
        # 白名單 IP（15 分鐘 TTL）
        if time.time() - self._wl_at >= WHITELIST_TTL:
            self._wl4, self._wl6 = self._resolve_allow()
            self._wl_at = time.time()
            self._nft_replace(WHITELIST4, self._wl4)
            self._nft_replace(WHITELIST6, self._wl6)
        # study 裝置 IP（IPv4 來自 dhcp.leases；IPv6 來自鄰居表，否則 IPv6 下載完全不壓）
        s4, s6 = set(), set()
        v6map = self._ipv6_map()
        for dev in devices:
            if self.mode_for(dev["mac"]) == "study":
                ip = dev.get("ip") or ""
                (s6 if ":" in ip else s4).add(ip)
                for v6 in v6map.get(dev["mac"], []):
                    s6.add(v6)
        if (s4 or s6) and not self._throttle_ready:
            self._throttle_setup()
            self._throttle_ready = True
            print("[throttle] tc+nft 上線，study 裝置非白名單壓 %dkbps" % THROTTLE_RATE_KBPS)
        if s4 != self._tsrc4:
            self._nft_replace(TSRC4, s4)
            self._tsrc4 = s4
        if s6 != self._tsrc6:
            self._nft_replace(TSRC6, s6)
            self._tsrc6 = s6


# ---- 自助綁定：極簡 HTTP server（孩子前端 <img> beacon 打 GET /bind?code=XXXX）----
BIND_PORT = 8080

_1x1_GIF = (
    b"GIF89a\x01\x00\x01\x00\x80\x00\x00\x00\x00\x00\xff\xff\xff"
    b"!\xf9\x04\x01\x00\x00\x00\x00,\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02D\x01\x00;"
)


def _send_gif(conn):
    body = _1x1_GIF
    head = (b"HTTP/1.1 200 OK\r\n"
            b"Content-Type: image/gif\r\n"
            b"Content-Length: " + str(len(body)).encode() + b"\r\n"
            b"Cache-Control: no-store\r\n"
            b"Access-Control-Allow-Origin: *\r\n"
            b"Connection: close\r\n\r\n")
    try:
        conn.sendall(head + body)
    except OSError:
        pass


def _lookup_mac(ip):
    """IP -> MAC：先 /proc/net/arp，再 /tmp/dhcp.leases。"""
    try:
        with open("/proc/net/arp") as f:
            for line in f:
                p = line.split()
                if len(p) >= 4 and p[0] == ip and p[3] != "00:00:00:00:00:00":
                    return p[3].lower()
    except OSError:
        pass
    try:
        with open("/tmp/dhcp.leases") as f:
            for line in f:
                p = line.split()
                if len(p) >= 4 and p[2] == ip:
                    return p[1].lower()
    except OSError:
        pass
    return ""


def _gas_pair(code, mac):
    """呼叫 GAS pair(code, mac) 把這台裝置綁到孩子帳號。"""
    body = json.dumps({"action": "pair", "code": code, "mac": mac,
                       "name": "孩子平板"}).encode("utf-8")
    req = urllib.request.Request(GAS_URL, data=body,
                                 headers={"Content-Type": "text/plain"}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            return json.loads(r.read().decode("utf-8"))
    except Exception as e:
        return {"ok": False, "error": str(e)}


def _bind_server():
    """監聽 0.0.0.0:8080，處理 GET /bind?code=XXXX（被動混合內容 beacon，繞 HTTPS 限制）。"""
    srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    try:
        srv.bind(("0.0.0.0", BIND_PORT))
    except OSError as e:
        print("[bind] 綁定 %d 失敗: %s" % (BIND_PORT, e))
        return
    srv.listen(8)
    srv.settimeout(30)
    print("[bind] 自助綁定監聽 0.0.0.0:%d" % BIND_PORT)
    while True:
        try:
            conn, addr = srv.accept()
        except OSError:
            continue
        try:
            conn.settimeout(5)
            req = b""
            while b"\r\n\r\n" not in req and len(req) < 4096:
                chunk = conn.recv(1024)
                if not chunk:
                    break
                req += chunk
            first = (req.split(b"\r\n", 1)[0]).decode("utf-8", "replace") if req else ""
            parts = first.split(" ")
            path = parts[1] if len(parts) > 1 else ""
            code = ""
            if "?" in path:
                for kv in path.split("?", 1)[1].split("&"):
                    if kv.startswith("code="):
                        code = kv[5:]
            ip = addr[0]
            mac = _lookup_mac(ip)
            if code and mac:
                r = _gas_pair(code, mac)
                print("[bind] ip=%s mac=%s code=%s -> %s" % (ip, mac, code, r.get("ok")))
            else:
                print("[bind] 無法解析 ip=%s code=%s mac=%s" % (ip, code, mac))
        except Exception as e:
            print("[bind] 處理失敗:", e)
        finally:
            try:
                _send_gif(conn)
            except Exception:
                pass
            try:
                conn.close()
            except Exception:
                pass

    # ---- 每秒執法 ----
    def enforce_once(self):
        if not self.schedule:
            return
        devices = self.online_devices()
        for dev in devices:
            mac = dev["mac"]
            want = self.mode_for(mac)            # 'free' or 'study'
            if self._applied.get(mac) == want:
                continue
            self.apply_filtering(mac, enabled=(want == "study"), ip=dev.get("ip"))
            self._applied[mac] = want
        self._throttle_tick(devices)

    def run(self):
        # 限流關閉時，開機就把殘留的 tc qdisc 清掉（kernel 狀態不隨 OTA 重啟消失）
        if not THROTTLE_ENABLED:
            _sh(TC + " qdisc del dev " + THROTTLE_IF + " root")
            _sh(NFT + " delete set " + THROTTLE_TABLE + " " + TSRC4)
            _sh(NFT + " delete set " + THROTTLE_TABLE + " " + TSRC6)
            _sh(NFT + " delete set " + THROTTLE_TABLE + " " + WHITELIST4)
            _sh(NFT + " delete set " + THROTTLE_TABLE + " " + WHITELIST6)
        # 盒子 WAN 無 IPv6 預設路由 → 關 LAN 的 RA/DHCPv6，讓孩子裝置 fallback IPv4
        # （Roblox 這類 IPv6-preferring App 在「有 ULA 地址但無路由」時會 CONNECTION ERROR）
        _sh("uci set dhcp.lan.ra='disabled'")
        _sh("uci set dhcp.lan.dhcpv6='disabled'")
        _sh("uci commit dhcp")
        _sh("/etc/init.d/odhcpd restart")
        # 自助綁定 server（獨立 thread，不擋執法主迴圈）
        if threading:
            try:
                threading.Thread(target=_bind_server, daemon=True).start()
            except Exception as e:
                print("[bind] 啟動失敗:", e)
        while True:
            now = time.time()
            if now - self.synced_at >= self.interval:
                self.sync()
            self.enforce_once()
            time.sleep(1)


if __name__ == "__main__":
    Enforcer().run()
