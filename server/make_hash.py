"""Make the password hash for DASH_PASSWORD_HASH. Run on your own computer:

    python make_hash.py

It asks for the password (typing is hidden) and prints one line. Paste that line
into Render as DASH_PASSWORD_HASH. The password itself is never saved anywhere.
"""
import base64
import getpass
import hashlib
import os
import sys

N, R, P = 2 ** 15, 8, 1


def b64(b):
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


pw = getpass.getpass("Dashboard password (hidden): ")
if len(pw) < 12:
    sys.exit("Use at least 12 characters, ideally a long random one.")
if pw != getpass.getpass("Type it again: "):
    sys.exit("They didn't match. Run it again.")
salt = os.urandom(16)
h = hashlib.scrypt(pw.encode(), salt=salt, n=N, r=R, p=P, dklen=32, maxmem=128 * 1024 * 1024)
print("\nPaste this whole line into Render as DASH_PASSWORD_HASH:\n")
print(f"scrypt${N}${R}${P}${b64(salt)}${b64(h)}")
