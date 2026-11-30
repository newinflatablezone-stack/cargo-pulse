"""Apply one sealed batch of contact corrections on the deployment host."""
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import subprocess
import sys
from contextlib import closing

release = Path(sys.argv[1])
state = Path('/var/lib/cargo-pulse/contact-backfill-20261130')
state.mkdir(mode=0o700, exist_ok=True)
os.umask(0o077)
key = state / 'private.pem'
ciphertext = release / 'deploy/tencent/contact-backfill.sealed'
receipt = state / 'receipt.json'
dist = release / 'dist'

if not ciphertext.is_file():
    if not key.is_file():
        subprocess.run(['openssl', 'genpkey', '-algorithm', 'RSA',
                        '-pkeyopt', 'rsa_keygen_bits:3072', '-out', str(key)],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True)
    public = subprocess.check_output(['openssl', 'pkey', '-in', str(key), '-pubout'])
    target = dist / 'contact-backfill-public.pem'
    target.write_bytes(public)
    target.chmod(0o644)
    sys.exit()

sealed = ciphertext.read_bytes()
digest = hashlib.sha256(sealed).hexdigest()
if receipt.is_file():
    result = json.loads(receipt.read_text())
    if result['batch'] != digest:
        raise SystemExit('Unexpected contact correction batch')
else:
    clear = subprocess.check_output([
        'openssl', 'pkeyutl', '-decrypt', '-inkey', str(key), '-pkeyopt', 'rsa_padding_mode:oaep',
        '-pkeyopt', 'rsa_oaep_md:sha256', '-pkeyopt', 'rsa_mgf1_md:sha256'
    ], input=sealed)
    updates = json.loads(clear)
    if not isinstance(updates, dict) or len(updates) != 4:
        raise SystemExit('Expected four contact corrections')
    for number, email in updates.items():
        if not re.fullmatch(r'[A-Z0-9]{3,16}', number) or not isinstance(email, str) or not re.fullmatch(r'[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}', email):
            raise SystemExit('Invalid order or contact in correction batch')
    statuses = []
    database = 'file:/var/lib/cargo-pulse/data/cargo-pulse.sqlite?mode=rw'
    with closing(sqlite3.connect(database, uri=True, timeout=15)) as db:
        with db:
            db.execute('BEGIN IMMEDIATE')
            records = db.execute("select record_id, data from records where table_name='orders'").fetchall()
            orders = {number: [] for number in updates}
            for row_id, raw in records:
                order = json.loads(raw)
                number = re.sub(r'^#\s*', '', str(order.get('order_no') or '').strip()).upper()
                if number in orders and not order.get('deleted_at') and order.get('current_step') != 'salesperson_draft':
                    orders[number].append((row_id, order))
            for number, email in updates.items():
                matches = orders[number]
                if len(matches) != 1:
                    statuses.append('missing' if not matches else 'ambiguous')
                    continue
                row_id, order = matches[0]
                info = order.get('customer_info') or ''
                if not isinstance(info, str):
                    statuses.append('invalid_contact')
                    continue
                tokens = re.findall(r'[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}', info)
                if email.casefold() not in {token.casefold() for token in tokens}:
                    order['customer_info'] = info + ('' if not info or info.endswith('\n') else '\n') + email
                    db.execute("update records set data=? where table_name='orders' and record_id=?",
                               (json.dumps(order, ensure_ascii=False), row_id))
                saved = db.execute("select data from records where table_name='orders' and record_id=?", (row_id,)).fetchone()
                contacts = json.loads(saved[0]).get('customer_info', '')
                verified = re.findall(r'[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}', contacts)
                if email.casefold() not in {token.casefold() for token in verified}:
                    raise SystemExit('Contact correction verification failed')
                statuses.append('verified')
    result = {'batch': digest, 'statuses': statuses}
    temporary_receipt = receipt.with_suffix('.tmp')
    temporary_receipt.write_text(json.dumps(result))
    temporary_receipt.replace(receipt)
key.unlink(missing_ok=True)
target = dist / 'contact-backfill-status.json'
target.write_text(json.dumps(result))
target.chmod(0o644)
