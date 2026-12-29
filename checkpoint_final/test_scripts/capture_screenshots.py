"""
Capture high-resolution screenshots of all 4 role dashboards using Edge headless.
"""
import os
import subprocess
import time

EDGE_PATH = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
OUTPUT_DIR = os.path.abspath("screenshots")
os.makedirs(OUTPUT_DIR, exist_ok=True)

DASHBOARDS = [
    ("admin_dashboard.png", "http://localhost:3000/#/admin/dashboard"),
    ("resident_dashboard.png", "http://localhost:3000/#/resident/dashboard"),
    ("security_dashboard.png", "http://localhost:3000/#/security/dashboard"),
    ("maintenance_dashboard.png", "http://localhost:3000/#/maintenance/dashboard")
]

for filename, url in DASHBOARDS:
    out_path = os.path.join(OUTPUT_DIR, filename)
    cmd = [
        EDGE_PATH,
        "--headless",
        "--disable-gpu",
        "--hide-scrollbars",
        "--window-size=1440,960",
        f"--screenshot={out_path}",
        "--virtual-time-budget=3000",
        url
    ]
    print(f"Capturing {filename} from {url}...")
    res = subprocess.run(cmd, capture_output=True, text=True)
    if os.path.exists(out_path):
        size_kb = os.path.getsize(out_path) / 1024
        print(f"✅ Successfully captured {filename} ({size_kb:.1f} KB)")
    else:
        print(f"❌ Failed to capture {filename}: {res.stderr}")

print("Screenshot capture complete.")
