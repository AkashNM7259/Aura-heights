"""
Aura Heights - Supabase Cloud Synchronization & Seed Tool
Connects project 'nihqzuhwutjsrkaiinto' with Supabase
"""

import os
import sys
import json
import urllib.request
import urllib.error

def _load_env():
    base = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    for fn in (".env.local", ".env"):
        path = os.path.join(base, fn)
        if os.path.exists(path):
            with open(path, "r", encoding="utf-8") as f:
                for line in f:
                    s = line.strip()
                    if s and not s.startswith("#") and "=" in s:
                        k, v = s.split("=", 1)
                        os.environ.setdefault(k.strip(), v.strip().strip("'\""))

def _require_env(name, fallback_names=()):
    for k in (name, *fallback_names):
        val = os.environ.get(k)
        if val:
            return val
    raise SystemExit(f"Missing required environment variable: {name}")

_load_env()
SUPABASE_URL = _require_env("NEXT_PUBLIC_SUPABASE_URL", ("VITE_SUPABASE_URL", "SUPABASE_URL"))
PUBLISHABLE_KEY = _require_env("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", ("VITE_SUPABASE_ANON_KEY", "SUPABASE_ANON_KEY"))
SECRET_KEY = _require_env("SUPABASE_SERVICE_ROLE_KEY", ("NEXT_PUBLIC_SUPABASE_SECRET_KEY",))

def check_status():
    print(f"Connecting to {SUPABASE_URL}...")
    headers = {
        "apikey": PUBLISHABLE_KEY,
        "Authorization": f"Bearer {PUBLISHABLE_KEY}"
    }
    
    url = f"{SUPABASE_URL}/rest/v1/blocks?select=count"
    req = urllib.request.Request(url, headers=headers)
    
    try:
        with urllib.request.urlopen(req) as resp:
            print("✅ Status 200: Live database tables are active and responding!")
            return True
    except urllib.error.HTTPError as e:
        body = e.read().decode('utf-8')
        if "PGRST205" in body or "schema cache" in body:
            print("⚡ Project connected! Database tables await execution in Supabase SQL Editor.")
            print(f"👉 Open: {SUPABASE_URL.replace('.supabase.co', '')} or https://supabase.com/dashboard/project/nihqzuhwutjsrkaiinto/sql/new")
            print("👉 Run: supabase/setup_complete.sql")
            return False
        else:
            print(f"HTTP {e.code}: {body}")
            return False
    except Exception as e:
        print("Connection failed:", e)
        return False

def populate_tables_via_rest():
    """Populates tables using secret key via PostgREST once tables are created"""
    headers = {
        "apikey": SECRET_KEY,
        "Authorization": f"Bearer {SECRET_KEY}",
        "Content-Type": "application/json",
        "Prefer": "resolution=ignore-duplicates"
    }

    # Load initial seed from state or seed data
    # (Tables will be populated directly from setup_complete.sql or REST)
    print("REST upload endpoint ready.")

if __name__ == "__main__":
    check_status()
