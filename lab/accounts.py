import json
import subprocess
import sys
import urllib.request

SERVER = "http://synapse:8008"

for account in sys.argv[1:] or ("alice", "bob", "charlie"):
    password = f"{account}-koalachat-lab"
    # The admin command prints no access token. Ignore an existing account only
    # after confirming that its deterministic lab credentials work.
    result = subprocess.run(
        ["register_new_matrix_user", "-c", "/lab/homeserver.yaml", "-u", account,
         "-p", password, "--no-admin", SERVER],
        capture_output=True,
        text=True,
        timeout=30,
    )
    if result.returncode:
        if "User ID already taken" not in result.stdout + result.stderr:
            raise SystemExit(f"Registration failed for {account}")
        body = json.dumps({"type": "m.login.password", "identifier": {
            "type": "m.id.user", "user": account}, "password": password}).encode()
        login = urllib.request.Request(f"{SERVER}/_matrix/client/v3/login", body,
                                       {"Content-Type": "application/json"})
        with urllib.request.urlopen(login, timeout=10) as response:
            token = json.load(response)["access_token"]
        logout = urllib.request.Request(f"{SERVER}/_matrix/client/v3/logout", b"{}",
                                        {"Authorization": f"Bearer {token}",
                                         "Content-Type": "application/json"})
        with urllib.request.urlopen(logout, timeout=10):
            pass
    print(f"Account ready: @{account}:koalachat.test", flush=True)
