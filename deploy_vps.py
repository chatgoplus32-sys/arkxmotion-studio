"""Deploy build frontend + sumber server ke VPS.

Kredensial TIDAK lagi tertanam di skrip ini: nilainya dibaca dari environment
atau dari `.env` (daftar kuncinya ada di `.env.example`). Kalau kurang lengkap,
skrip berhenti dengan pesan yang jelas — bukan menebak atau memakai nilai
bawaan yang bisa mengarah ke server yang salah.

Jalankan:
    python deploy_vps.py           # deploy penuh (unggah dist/ + sumber, restart pm2)
    python deploy_vps.py --check   # hanya uji kredensial & koneksi, tanpa mengubah apa pun
"""
import os
import stat
import sys

import paramiko

from deploy_config import verify_host_key, vps_config

sys.stdout.reconfigure(encoding='utf-8', errors='replace')

_cfg = vps_config()
VPS_HOST = _cfg['host']
VPS_PORT = _cfg['port']
VPS_USER = _cfg['user']
VPS_PASS = _cfg['password']
REMOTE_DIR = _cfg['remote_dir']
LOCAL_DIR = _cfg['local_dir']

print('🔗 Connecting to VPS...')
c = paramiko.SSHClient()
c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
c.connect(VPS_HOST, port=VPS_PORT, username=VPS_USER, password=VPS_PASS, timeout=15, allow_agent=False, look_for_keys=False)
verify_host_key(c)
print('  Connected ✓')

if '--check' in sys.argv:
    _in, _out, _err = c.exec_command(f'cd {REMOTE_DIR} && hostname && git log --oneline -1', timeout=15)
    _text = _out.read().decode('utf-8', errors='replace').strip()
    print('  ' + _text.replace(chr(10), chr(10) + '  '))
    c.close()
    print('\n✅ Kredensial valid — mode --check: tidak ada berkas diunggah, tidak ada restart.')
    sys.exit(0)

sftp = c.open_sftp()

# Files to upload
local_dist = os.path.join(LOCAL_DIR, 'dist')
remote_dist = REMOTE_DIR + '/dist'

# Upload dist/ folder recursively
print('\n📦 Uploading dist/...')
for root, dirs, files in os.walk(local_dist):
    rel = os.path.relpath(root, local_dist)
    remote_path = remote_dist + '/' + rel.replace('\\', '/')
    try:
        sftp.listdir(remote_path)
    except FileNotFoundError:
        sftp.mkdir(remote_path)
    for f in files:
        local_file = os.path.join(root, f)
        remote_file = remote_path + '/' + f
        # confirm=False: paramiko 5 melakukan stat() setelah transfer untuk
        # mencocokkan ukuran. Kalau file dihapus (mis. oleh deploy lain yang
        # jalan bersamaan) stat() melempar FileNotFoundError dan deploy
        # berhenti di tengah jalan meskipun transfer-nya sudah berhasil.
        sftp.put(local_file, remote_file, confirm=False)
        print(f'  ✓ {rel}/{f}')

# ── Bersihkan artefak build lama ──────────────────────────────────────
# Deploy hanya MENGUNGGAH, jadi setiap deploy menumpukkan berkas hash lama
# di dist/ (18 Okt 2026: menumpuk puluhan chunk ImageToVideo-* basi bekas
# build sebelumnya). Pembersihan dijalankan SETELAH unggahan selesai — indeks
# aktif dan seluruh chunk-nya sudah ada lebih dulu, jadi tidak ada jendela
# waktu di mana index.html atau chunk-nya hilang dari server. Gagal bersih
# tidak membatalkan deploy (hanya peringatan) — unggahan sudah sukses.
print('\n🧹 Membersihkan artefak build lama di dist/...')

local_rel = set()
for root, _dirs, files in os.walk(local_dist):
    rel = os.path.relpath(root, local_dist).replace('\\', '/')
    for f_name in files:
        local_rel.add(f_name if rel == '.' else rel + '/' + f_name)


def _remote_tree(base, rel=''):
    "Daftar (file, direktori) relatif di bawah base via SFTP, rekursif."
    files, dirs = [], []
    path = base + ('/' + rel if rel else '')
    for entry in sftp.listdir_attr(path):
        child = entry.filename if not rel else rel + '/' + entry.filename
        if stat.S_ISDIR(entry.st_mode):
            dirs.append(child)
            sub_files, sub_dirs = _remote_tree(base, child)
            files += sub_files
            dirs += sub_dirs
        else:
            files.append(child)
    return files, dirs


try:
    remote_files, remote_dirs = _remote_tree(remote_dist)
    stale = sorted(name for name in remote_files if name not in local_rel)
    for rel_path in stale:
        sftp.remove(remote_dist + '/' + rel_path)
    # Rapikan direktori yang kini kosong: terdalam lebih dulu.
    removed_dirs = 0
    for d_name in sorted(remote_dirs, key=lambda s: s.count('/'), reverse=True):
        try:
            if not sftp.listdir(remote_dist + '/' + d_name):
                sftp.rmdir(remote_dist + '/' + d_name)
                removed_dirs += 1
        except OSError:
            pass
    if stale:
        shown = ', '.join(stale[:5]) + (' ...' if len(stale) > 5 else '')
        print('  ✓ %d berkas basi dihapus: %s' % (len(stale), shown))
        print('  ✓ %d direktori kosong dihapus' % removed_dirs)
    else:
        print('  ✓ tidak ada berkas basi')
except Exception as exc:  # pembersihan kosmetik, jangan membatalkan deploy
    print('  ⚠ Pembersihan dilewati: %s' % exc)

# Upload server directory
server_local = os.path.join(LOCAL_DIR, 'server')
server_remote = REMOTE_DIR + '/server'
for root, dirs, files in os.walk(server_local):
    rel = os.path.relpath(root, LOCAL_DIR)
    remote_path = REMOTE_DIR + '/' + rel.replace('\\', '/')
    try:
        sftp.listdir(remote_path)
    except FileNotFoundError:
        sftp.mkdir(remote_path)
    for f in files:
        if f.endswith('.db') or f.endswith('.db-journal'):
            continue  # skip database
        local_file = os.path.join(root, f)
        remote_file = remote_path + '/' + f
        sftp.put(local_file, remote_file, confirm=False)
        print(f'  ✓ {rel}/{f}')

# Upload shared/ — dipakai server DAN frontend (harga, katalog paket). Tanpa
# ini, perubahan shared/pricing.ts tidak pernah sampai ke VPS: server tetap
# membaca salinan lama, sehingga tarif yang ditagih berbeda dari yang di-deploy
# (1 Nov 2026: model Seavi 2 token masih dipotong 1 token di produksi).
shared_local = os.path.join(LOCAL_DIR, 'shared')
for root, dirs, files in os.walk(shared_local):
    rel = os.path.relpath(root, LOCAL_DIR)
    remote_path = REMOTE_DIR + '/' + rel.replace('\\', '/')
    try:
        sftp.listdir(remote_path)
    except FileNotFoundError:
        sftp.mkdir(remote_path)
    for f in files:
        local_file = os.path.join(root, f)
        remote_file = remote_path + '/' + f
        sftp.put(local_file, remote_file, confirm=False)
        print(f'  ✓ {rel}/{f}')

# Upload python/ — dipakai untuk pemrosesan AI di sisi server (watermark
# cleaning, dll.). Tidak diunggah ke production sebelumnya, jadi tambahkan
# di sini untuk memastikan deploy selalu menyertakan versi terbaru.
python_local = os.path.join(LOCAL_DIR, 'python')
python_remote = REMOTE_DIR + '/python'
for root, dirs, files in os.walk(python_local):
    rel = os.path.relpath(root, LOCAL_DIR)
    remote_path = REMOTE_DIR + '/' + rel.replace('\\', '/')
    try:
        sftp.listdir(remote_path)
    except FileNotFoundError:
        sftp.mkdir(remote_path)
    for f in files:
        local_file = os.path.join(root, f)
        remote_file = remote_path + '/' + f
        sftp.put(local_file, remote_file, confirm=False)
        print(f'  ✓ {rel}/{f}')

# Verifikasi: ukuran file server di VPS harus sama dengan lokal. Tanpa cek
# ini, kegagalan upload satu file (mis. routes/nexabot.ts) tidak kelihatan
# sampai fitur baru menjawab 404 di produksi.
print('')
print('Verifikasi ukuran file server...')
_beda = []
for root, _dirs, files in os.walk(server_local):
    for f in files:
        if f.endswith(('.db', '.db-journal')):
            continue
        local_file = os.path.join(root, f)
        rel = os.path.relpath(local_file, LOCAL_DIR).replace(os.sep, '/')
        try:
            remote_size = sftp.stat(REMOTE_DIR + '/' + rel).st_size
        except Exception:
            _beda.append(rel + ' (tidak ada di VPS)')
            continue
        if remote_size != os.path.getsize(local_file):
            _beda.append(rel + ' (%d != %d byte)' % (remote_size, os.path.getsize(local_file)))
if _beda:
    print('  PERINGATAN: ukuran tidak cocok:')
    for b in _beda:
        print('    - ' + b)
else:
    print('  OK: semua file server sama ukurannya')

# Upload specific root files
# package.json + package-lock.json WAJIB ikut: tanpa keduanya, npm install di
# VPS memakai manifest LAMA sehingga dependensi baru (mis. imapflow) tidak
# pernah terpasang dan server jatuh dengan ERR_MODULE_NOT_FOUND (Nov 2026).
for f in ['tsconfig.json', 'vite.config.ts', 'package.json', 'package-lock.json']:
    local_file = os.path.join(LOCAL_DIR, f)
    remote_file = REMOTE_DIR + '/' + f
    try:
        sftp.put(local_file, remote_file, confirm=False)
        print(f'  ✓ {f}')
    except Exception as e:
        print(f'  ⚠ {f}: {e}')

# ── Sinkronkan kunci Gemini Studio ke .env VPS ────────────────────────
# Relay AI Studio membaca GEMINI_API_KEY dari .env server. Deploy mengunggah
# kode, bukan .env, jadi tanpa langkah ini kunci yang sudah diuji di lokal
# tertinggal dan Studio menjawab 503 di produksi. Hanya baris ini yang
# ditambahkan bila belum ada: isi .env lain tidak disentuh, dan nilainya tidak
# pernah dicetak.
def _sync_gemini_key():
    local_env = os.path.join(LOCAL_DIR, '.env')
    if not os.path.isfile(local_env):
        return
    nilai = ''
    with open(local_env, encoding='utf-8', errors='replace') as fh:
        for baris in fh:
            if baris.startswith('GEMINI_API_KEY='):
                nilai = baris.split('=', 1)[1].strip()
    if not nilai:
        return
    remote_env = REMOTE_DIR + '/.env'
    try:
        with sftp.open(remote_env, 'r') as fh:
            konten = fh.read().decode('utf-8', errors='replace')
    except FileNotFoundError:
        konten = ''
    if any(b.startswith('GEMINI_API_KEY=') for b in konten.splitlines()):
        print('  ✓ GEMINI_API_KEY sudah ada di .env VPS (tidak diubah)')
        return
    with sftp.open(remote_env, 'a') as fh:
        fh.write(('\n' if konten and not konten.endswith('\n') else '') + 'GEMINI_API_KEY=' + nilai + '\n')
    print('  ✓ GEMINI_API_KEY ditambahkan ke .env VPS')


# ── Sinkronkan akses token RunningHub ke .env VPS ──────────────────────────
# Relay RunningHub membaca RUNNINGHUB_ACCESS_TOKEN dari .env server, sedangkan
# deploy mengunggah kode — bukan .env. Token punya masa berlaku (klaim exp di
# dalam JWT), jadi selain menambah bila belum ada, nilai yang berbeda ikut
# diperbarui supaya rotate token langsung sampai ke produksi. Hanya baris ini
# yang disentuh; nilainya tidak pernah dicetak.
def _sync_runninghub_token():
    local_env = os.path.join(LOCAL_DIR, '.env')
    if not os.path.isfile(local_env):
        return
    nilai = ''
    with open(local_env, encoding='utf-8', errors='replace') as fh:
        for baris in fh:
            if baris.startswith('RUNNINGHUB_ACCESS_TOKEN='):
                nilai = baris.split('=', 1)[1].strip()
    if not nilai:
        return
    kunci = 'RUNNINGHUB_ACCESS_TOKEN='
    remote_env = REMOTE_DIR + '/.env'
    try:
        with sftp.open(remote_env, 'r') as fh:
            konten = fh.read().decode('utf-8', errors='replace')
    except FileNotFoundError:
        konten = ''
    lama = konten.splitlines()
    if any(b.startswith(kunci) for b in lama):
        if kunci + nilai in lama:
            print('  ✓ RUNNINGHUB_ACCESS_TOKEN sudah sama di .env VPS')
            return
        # Nilai lama (token kedaluwarsa / diganti) → timpa, baris lain aman.
        baru = [(kunci + nilai) if b.startswith(kunci) else b for b in lama]
        akhir_baris = '\n' if konten.endswith('\n') else ''
        with sftp.open(remote_env, 'w') as fh:
            fh.write('\n'.join(baru) + akhir_baris)
        print('  ✓ RUNNINGHUB_ACCESS_TOKEN diperbarui di .env VPS (token lama diganti)')
        return
    with sftp.open(remote_env, 'a') as fh:
        fh.write(('\n' if konten and not konten.endswith('\n') else '') + kunci + nilai + '\n')
    print('  ✓ RUNNINGHUB_ACCESS_TOKEN ditambahkan ke .env VPS')


# ── Sinkronkan kunci PAYMENT_IMAP_* ke .env VPS ──────────────────────────
# Verifikasi otomatis QRIS manual memakai inbox IMAP; deploy tidak mengunggah
# .env, jadi kredensialnya diselaraskan baris ini saja. Nilai tidak pernah
# dicetak. Baris non-PAYMENT_IMAP di .env VPS tidak disentuh.
def _sync_payment_imap():
    local_env = os.path.join(LOCAL_DIR, '.env')
    if not os.path.isfile(local_env):
        return
    # Baris kosong di lokal TIDAK ditulis — supaya kredensial yang sudah
    # terpasang langsung di .env VPS tidak terhapus diam-diam saat deploy
    # berikutnya. Yang kosong berarti "biarkan milik server", bukan "kosongkan".
    keys = ['PAYMENT_IMAP_HOST', 'PAYMENT_IMAP_PORT', 'PAYMENT_IMAP_SECURE',
            'PAYMENT_IMAP_USER', 'PAYMENT_IMAP_PASS', 'PAYMENT_IMAP_ENABLED',
            'PAYMENT_INGEST_SECRET',
            'VELIANPAY_BASE_URL', 'VELIANPAY_API_KEY', 'VELIANPAY_ENABLED',
            'VELIANPAY_CALLBACK_URL', 'VELIANPAY_WEBHOOK_SECRET']
    nilai = {}
    with open(local_env, encoding='utf-8', errors='replace') as fh:
        for baris in fh:
            for kunci in keys:
                if baris.startswith(kunci + '='):
                    nilai[kunci] = baris.split('=', 1)[1].strip()
    if not nilai:
        return
    # Buang nilai kosong supaya tidak menimpa kredensial VPS dengan baris kosong.
    nilai = {k: v for k, v in nilai.items() if v}
    if not nilai:
        return
    remote_env = REMOTE_DIR + '/.env'
    try:
        with sftp.open(remote_env, 'r') as fh:
            konten = fh.read().decode('utf-8', errors='replace')
    except FileNotFoundError:
        konten = ''
    baru = konten.splitlines()
    disentuh = 0
    for kunci, val in nilai.items():
        ketemu = False
        for i, b in enumerate(baru):
            if b.startswith(kunci + '='):
                if b != kunci + '=' + val:
                    baru[i] = kunci + '=' + val
                    disentuh += 1
                ketemu = True
                break
        if not ketemu:
            baru.append(kunci + '=' + val)
            disentuh += 1
    akhir_baris = '\n' if konten.endswith('\n') else ('\n' if konten else '')
    with sftp.open(remote_env, 'w') as fh:
        fh.write('\n'.join(baru) + akhir_baris)
    print(f'  ✓ PAYMENT_IMAP_* selaras di .env VPS ({disentuh} baris ditambahkan/diperbarui)')


try:
    _sync_gemini_key()
except Exception as exc:
    print('  ⚠ Sinkronisasi GEMINI_API_KEY dilewati: %s' % exc)

try:
    _sync_runninghub_token()
except Exception as exc:
    print('  ⚠ Sinkronisasi RUNNINGHUB_ACCESS_TOKEN dilewati: %s' % exc)

try:
    _sync_payment_imap()
except Exception as exc:
    print('  ⚠ Sinkronisasi PAYMENT_IMAP_* dilewati: %s' % exc)

sftp.close()
print('\n✅ Files uploaded!')

# Restart server
print('\n🔄 Restarting server...')
# `npm ci` memasang persis sesuai lockfile (sama seperti workflow GitHub Actions),
# supaya build VPS tidak menyimpang dari build lokal karena node_modules lama.
stdin, stdout, stderr = c.exec_command(f'cd {REMOTE_DIR} && npm ci --include=dev 2>&1 | tail -5', timeout=180)
out = stdout.read().decode('utf-8', errors='replace')
print(out)

stdin, stdout, stderr = c.exec_command(f'cd {REMOTE_DIR} && pm2 restart arkxmotion --update-env 2>&1', timeout=30)
out = stdout.read().decode('utf-8', errors='replace')
err = stderr.read().decode('utf-8', errors='replace')
print(out or err)

# Wait and check liveness (deep /api/health also probes external upstreams)
print('\n⏳ Waiting for server...')
stdin, stdout, stderr = c.exec_command('sleep 3 && curl -s http://localhost:6000/api/health/live 2>/dev/null || curl -s http://localhost:6000/ 2>/dev/null | head -1', timeout=15)
out = stdout.read().decode('utf-8', errors='replace')
print(f'Liveness: {out}')

stdin, stdout, stderr = c.exec_command('pm2 list 2>/dev/null | grep arkxmotion', timeout=10)
out = stdout.read().decode('utf-8', errors='replace')
print(f'PM2: {out}')

c.close()
print('\n✅ Deploy complete!')
