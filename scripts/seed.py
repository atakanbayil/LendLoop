#!/usr/bin/env python3
"""Dev-only demo seed: 10 Clerk test users, each lending 2-3 tools with a photo.

Users are real Clerk development accounts (email with +clerk_test, sign in with
code 424242) registered in the local Convex deployment through the same function
the Clerk webhook calls (users:applyClerkEvent), because Clerk's webhook can't
reach 127.0.0.1. Owner, borrower and admin are the accounts the smoke tests use.

Tool photos are Wikimedia Commons files under CC0, public domain, CC BY or
CC BY-SA. The seed downloads each one, uploads it to Convex file storage through
an internal upload URL, and attaches it with its credit (internal tools:setImage),
so the public page never loads anything from a third party. Each card shows the
credit and license and links to the file page.

Refuses to run unless the Clerk key is a development key (sk_test_), the Convex
URL is local, and ALLOW_TEST_HELPERS=true on the deployment. Re-runnable:
existing test users and tools are reused, and a tool that already has a photo is
skipped, so nothing is downloaded or uploaded twice. A Clerk user
with a seed email that is not marked as a test user stops the script untouched.

Only the Python standard library is used.  Run: npm run seed
"""

from __future__ import annotations

import json
import re
import secrets
import time
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent.parent
CLERK_API = "https://api.clerk.com/v1"
# Wikimedia asks automated clients for a descriptive User-Agent.
WIKIMEDIA_UA = "LendLoopSeed/1.0 (demo data seed for a local LendLoop install; Python urllib)"
PASSWORD_FILE = ROOT / ".seed-users.local.json"

# key, first name, last name, role. Emails are <key>+clerk_test@example.com.
USERS = [
    ("owner", "Ayse", "Owner", "user"),
    ("borrower", "Bora", "Borrower", "user"),
    ("admin", "Ceren", "Admin", "admin"),
    ("daniel", "Daniel", "Hughes", "user"),
    ("emma", "Emma", "Clarke", "user"),
    ("felix", "Felix", "Morgan", "user"),
    ("grace", "Grace", "Patel", "user"),
    ("henry", "Henry", "Walsh", "user"),
    ("isla", "Isla", "Bennett", "user"),
    ("jack", "Jack", "Turner", "user"),
]

# owner key -> (name, category, condition, description, photo key)
TOOLS = {
    "owner": [
        ("Cordless drill", "power_tools", "good", "18 V drill-driver with two batteries and a charger. Comes with a basic bit set for wood and metal.", "cordless drill"),
        ("Circular saw", "power_tools", "good", "185 mm circular saw with a sharp 24-tooth blade and a rip fence. Eye and ear protection included.", "circular saw"),
        ("Random orbit sander", "power_tools", "fair", "125 mm sander with dust bag. I'll add a few sheets of 80, 120 and 240 grit.", "orbital sander"),
    ],
    "borrower": [
        ("Camping stove", "camping", "good", "Compact gas stove that screws onto a standard canister. Canister not included.", "camping stove"),
        ("Sleeping bag", "camping", "good", "Three-season sleeping bag, comfortable down to about 2 C. Washed after every loan.", "sleeping bag"),
    ],
    "admin": [
        ("Projector", "other", "good", "Portable HD projector with HDMI cable and remote. Great for garden movie nights.", "projector"),
        ("Sewing machine", "other", "worn", "Sturdy vintage sewing machine for straight stitching and hems. Spare needles in the drawer.", "sewing machine"),
    ],
    "daniel": [
        ("Jigsaw", "power_tools", "good", "Corded jigsaw with variable speed and pendulum action. Two wood blades and one metal blade.", "jigsaw"),
        ("Angle grinder", "power_tools", "fair", "115 mm angle grinder with guard and side handle. Bring your own cutting or grinding discs.", "angle grinder"),
        ("Hammer drill", "power_tools", "good", "Corded hammer drill for masonry and concrete, with depth stop and masonry bits.", "hammer drill"),
    ],
    "emma": [
        ("Stand mixer", "kitchen", "new", "Tilt-head stand mixer with bowl, whisk, flat beater and dough hook. Please return it clean.", "stand mixer"),
        ("Pasta maker", "kitchen", "good", "Hand-crank pasta machine with cutters for tagliatelle and spaghetti.", "pasta maker"),
    ],
    "felix": [
        ("Lawn mower", "garden", "good", "Petrol rotary mower with grass box, fine for a medium lawn. Topped up with fuel when you get it.", "lawn mower"),
        ("Hedge trimmer", "garden", "fair", "Electric hedge trimmer with a 50 cm blade and a blade cover.", "hedge trimmer"),
    ],
    "grace": [
        ("Slow cooker", "kitchen", "good", "6-litre slow cooker with glass lid. Low, high and keep-warm settings.", "slow cooker"),
        ("Waffle iron", "kitchen", "good", "Non-stick waffle maker for two thick waffles at a time.", "waffle iron"),
    ],
    "henry": [
        ("Leaf blower", "garden", "good", "Petrol leaf blower, light enough for one-handed use. Ear defenders included.", "leaf blower"),
        ("Wheelbarrow", "garden", "worn", "Steel wheelbarrow with a pneumatic tyre. Handles soil, gravel and garden waste.", "wheelbarrow"),
    ],
    "isla": [
        ("Two-person tent", "camping", "good", "Freestanding dome tent for two, with rainfly, footprint and pegs. Packs to about 2.5 kg.", "tent"),
        ("Cool box", "camping", "good", "Wheeled cool box, keeps drinks cold for a weekend with ice packs.", "cool box"),
    ],
    "jack": [
        ("Extension ladder", "other", "good", "Aluminium ladder that extends to about 4 m. Please carry it with two people.", "extension ladder"),
        ("Carpet cleaner", "other", "fair", "Upright carpet cleaner with a hose attachment for stairs. Cleaning solution not included.", "carpet cleaner"),
    ],
}

# Wikimedia Commons files chosen for each tool (license-checked).
IMAGES = {
    "cordless drill": {
        "download": "https://thumb.wikimedia.org/wikipedia/commons/thumb/0/0c/Cordless_electric_%28screw%29_drill.jpg/960px-Cordless_electric_%28screw%29_drill.jpg",
        "author": "Fructibus",
        "license": "CC0",
        "source": "https://commons.wikimedia.org/wiki/File:Cordless_electric_(screw)_drill.jpg",
    },
    "circular saw": {
        "download": "https://upload.wikimedia.org/wikipedia/commons/8/85/Circular_Saw_-_unbranded.jpg",
        "author": "National Institute for Occupational Safety and Health",
        "license": "Public domain",
        "source": "https://commons.wikimedia.org/wiki/File:Circular_Saw_-_unbranded.jpg",
    },
    "orbital sander": {
        "download": "https://thumb.wikimedia.org/wikipedia/commons/thumb/e/e0/Random_orbit_sander.jpg/960px-Random_orbit_sander.jpg",
        "author": "Dave Pape",
        "license": "Public domain",
        "source": "https://commons.wikimedia.org/wiki/File:Random_orbit_sander.jpg",
    },
    "jigsaw": {
        "download": "https://upload.wikimedia.org/wikipedia/commons/7/74/Jigsaw_-_unbranded.jpg",
        "author": "National Institute for Occupational Safety and Health",
        "license": "Public domain",
        "source": "https://commons.wikimedia.org/wiki/File:Jigsaw_-_unbranded.jpg",
    },
    "angle grinder": {
        "download": "https://thumb.wikimedia.org/wikipedia/commons/thumb/d/db/AngleGrinder.jpg/960px-AngleGrinder.jpg",
        "author": "Wikimedia Commons contributor",
        "license": "CC BY-SA 2.0",
        "source": "https://commons.wikimedia.org/wiki/File:AngleGrinder.jpg",
    },
    "hammer drill": {
        "download": "https://upload.wikimedia.org/wikipedia/commons/5/53/Hammer_Drill_-_unbranded.jpg",
        "author": "National Institute for Occupational Safety and Health",
        "license": "Public domain",
        "source": "https://commons.wikimedia.org/wiki/File:Hammer_Drill_-_unbranded.jpg",
    },
    "lawn mower": {
        "download": "https://thumb.wikimedia.org/wikipedia/commons/thumb/1/13/Viking_lawn_mower.jpg/960px-Viking_lawn_mower.jpg",
        "author": "kallerna",
        "license": "CC BY-SA 3.0",
        "source": "https://commons.wikimedia.org/wiki/File:Viking_lawn_mower.jpg",
    },
    "hedge trimmer": {
        "download": "https://thumb.wikimedia.org/wikipedia/commons/thumb/4/49/Hedge_trimmer_modification_for_chainsaw_3.jpg/960px-Hedge_trimmer_modification_for_chainsaw_3.jpg",
        "author": "Benlisquare",
        "license": "CC BY-SA 4.0",
        "source": "https://commons.wikimedia.org/wiki/File:Hedge_trimmer_modification_for_chainsaw_3.jpg",
    },
    "leaf blower": {
        "download": "https://thumb.wikimedia.org/wikipedia/commons/thumb/d/da/Moscow%2C_Stihl_BG_86_leaf_blower%2C_Oct_2026_03.jpg/960px-Moscow%2C_Stihl_BG_86_leaf_blower%2C_Oct_2026_03.jpg",
        "author": "Retired electrician",
        "license": "CC0",
        "source": "https://commons.wikimedia.org/wiki/File:Moscow,_Stihl_BG_86_leaf_blower,_Oct_2026_03.jpg",
    },
    "wheelbarrow": {
        "download": "https://thumb.wikimedia.org/wikipedia/commons/thumb/7/77/Two_wheelbarrows.jpg/960px-Two_wheelbarrows.jpg",
        "author": "Oto Zapletal",
        "license": "CC BY 4.0",
        "source": "https://commons.wikimedia.org/wiki/File:Two_wheelbarrows.jpg",
    },
    "stand mixer": {
        "download": "https://thumb.wikimedia.org/wikipedia/commons/thumb/d/d9/White_KitchenAid_mixer_%28KSM150PSWH%29.jpg/960px-White_KitchenAid_mixer_%28KSM150PSWH%29.jpg",
        "author": "Your Best Digs",
        "license": "CC BY 2.0",
        "source": "https://commons.wikimedia.org/wiki/File:White_KitchenAid_mixer_(KSM150PSWH).jpg",
    },
    "pasta maker": {
        "download": "https://thumb.wikimedia.org/wikipedia/commons/thumb/1/1c/Pasta_Machine.jpg/960px-Pasta_Machine.jpg",
        "author": "Donovan Govan",
        "license": "CC BY-SA 3.0",
        "source": "https://commons.wikimedia.org/wiki/File:Pasta_Machine.jpg",
    },
    "slow cooker": {
        "download": "https://thumb.wikimedia.org/wikipedia/commons/thumb/6/65/6_quart_Crock_Pot_slow_cooker.jpg/960px-6_quart_Crock_Pot_slow_cooker.jpg",
        "author": "Your Best Digs",
        "license": "CC BY 2.0",
        "source": "https://commons.wikimedia.org/wiki/File:6_quart_Crock_Pot_slow_cooker.jpg",
    },
    "waffle iron": {
        "download": "https://upload.wikimedia.org/wikipedia/commons/2/26/Waffle_iron.JPG",
        "author": "Wikimedia Commons contributor",
        "license": "CC BY-SA 3.0",
        "source": "https://commons.wikimedia.org/wiki/File:Waffle_iron.JPG",
    },
    "tent": {
        "download": "https://thumb.wikimedia.org/wikipedia/commons/thumb/e/e1/Dome_tent_in_the_BWCA_%28CDM11452CT%29.jpg/960px-Dome_tent_in_the_BWCA_%28CDM11452CT%29.jpg",
        "author": "ModalPeak",
        "license": "CC BY-SA 4.0",
        "source": "https://commons.wikimedia.org/wiki/File:Dome_tent_in_the_BWCA_(CDM11452CT).jpg",
    },
    "camping stove": {
        "download": "https://upload.wikimedia.org/wikipedia/commons/7/75/Portable_stove.jpg",
        "author": "Duk (English Wikipedia)",
        "license": "CC BY-SA 3.0",
        "source": "https://commons.wikimedia.org/wiki/File:Portable_stove.jpg",
    },
    "sleeping bag": {
        "download": "https://thumb.wikimedia.org/wikipedia/commons/thumb/0/0c/OutDoor_2018%2C_Friedrichshafen_%281X7A0298%29.jpg/960px-OutDoor_2018%2C_Friedrichshafen_%281X7A0298%29.jpg",
        "author": "Matti Blume",
        "license": "CC BY-SA 4.0",
        "source": "https://commons.wikimedia.org/wiki/File:OutDoor_2018,_Friedrichshafen_(1X7A0298).jpg",
    },
    "cool box": {
        "download": "https://upload.wikimedia.org/wikipedia/commons/4/47/Rubbermaid_DuraChill_Cooler_-_Ice_Chest_%282613253830%29.jpg",
        "author": "Rubbermaid Products from Huntersville, North Carolina, United States",
        "license": "CC BY 2.0",
        "source": "https://commons.wikimedia.org/wiki/File:Rubbermaid_DuraChill_Cooler_-_Ice_Chest_(2613253830).jpg",
    },
    "extension ladder": {
        "download": "https://thumb.wikimedia.org/wikipedia/commons/thumb/0/00/Ladder_aluminum.jpg/960px-Ladder_aluminum.jpg",
        "author": "Amin",
        "license": "CC BY-SA 4.0",
        "source": "https://commons.wikimedia.org/wiki/File:Ladder_aluminum.jpg",
    },
    "projector": {
        "download": "https://thumb.wikimedia.org/wikipedia/commons/thumb/1/14/InFocus_IN34.jpg/960px-InFocus_IN34.jpg",
        "author": "Dave Pape",
        "license": "Public domain",
        "source": "https://commons.wikimedia.org/wiki/File:InFocus_IN34.jpg",
    },
    "sewing machine": {
        "download": "https://thumb.wikimedia.org/wikipedia/commons/thumb/b/bc/Vesta_sewing_machine_IMGP0718.jpg/960px-Vesta_sewing_machine_IMGP0718.jpg",
        "author": "Nikodem Nijaki",
        "license": "CC BY-SA 3.0",
        "source": "https://commons.wikimedia.org/wiki/File:Vesta_sewing_machine_IMGP0718.jpg",
    },
    "carpet cleaner": {
        "download": "https://thumb.wikimedia.org/wikipedia/commons/thumb/4/45/Floor_cleaner_inside_Sullivan_Hall.jpg/960px-Floor_cleaner_inside_Sullivan_Hall.jpg",
        "author": "Ktr101",
        "license": "CC BY-SA 3.0",
        "source": "https://commons.wikimedia.org/wiki/File:Floor_cleaner_inside_Sullivan_Hall.jpg",
    },
}


def fail(message: str) -> None:
    print(f"seed refused: {message}", file=sys.stderr)
    sys.exit(1)


def read_env_local() -> dict[str, str]:
    path = ROOT / ".env.local"
    if not path.exists():
        fail(".env.local not found")
    env = {}
    for line in path.read_text().splitlines():
        match = re.match(r"^([A-Z0-9_]+)=(.*)$", line.strip())
        if match:
            env[match.group(1)] = match.group(2).strip().strip("'\"")
    return env


def convex(*args: str) -> str:
    result = subprocess.run(["npx", "convex", *args], cwd=ROOT, capture_output=True, text=True)
    if result.returncode != 0:
        raise RuntimeError(f"npx convex {args[0]} {args[1] if len(args) > 1 else ''} failed: {result.stderr.strip()[-300:]}")
    return result.stdout.strip()


def convex_json(*args: str):
    return json.loads(convex(*args) or "null")


def clerk(secret: str, method: str, path: str, body: dict | None = None) -> tuple[int, object]:
    request = urllib.request.Request(
        f"{CLERK_API}{path}",
        method=method,
        data=json.dumps(body).encode() if body is not None else None,
        # Clerk sits behind Cloudflare, which rejects the default Python-urllib agent (error 1010).
        headers={"authorization": f"Bearer {secret}", "content-type": "application/json", "user-agent": "lendloop-seed/1.0"},
    )
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            return response.status, json.load(response)
    except urllib.error.HTTPError as error:
        try:
            return error.code, json.load(error)
        except ValueError:
            return error.code, {}


def clerk_error(payload: object, status: int) -> str:
    errors = payload.get("errors", []) if isinstance(payload, dict) else []
    return "; ".join(f"{e.get('code')}: {e.get('long_message') or e.get('message')}" for e in errors) or f"HTTP {status}"


def ensure_clerk_user(secret: str, email: str, first: str, last: str, passwords: dict) -> tuple[dict, bool]:
    status, found = clerk(secret, "GET", "/users?" + urllib.parse.urlencode({"email_address": email}))
    if status != 200:
        fail(f"Clerk lookup for {email} failed ({clerk_error(found, status)})")
    if isinstance(found, list) and found:
        user = found[0]
        if (user.get("private_metadata") or {}).get("e2eTestUser") is not True:
            fail(f"{email} exists in Clerk but is not marked as a test user; not touching it")
        return user, False
    base = {"email_address": [email], "first_name": first, "last_name": last, "private_metadata": {"e2eTestUser": True}}
    status, created = clerk(secret, "POST", "/users", {**base, "skip_password_requirement": True})
    if status == 200:
        return created, True
    # The instance only allows passwords: generate one and keep it local, never print it.
    password = secrets.token_urlsafe(18)
    status2, created = clerk(secret, "POST", "/users", {**base, "password": password})
    if status2 != 200:
        fail(f"could not create {email}: {clerk_error(created, status2)}")
    passwords[email] = password
    return created, True


def download(url: str) -> tuple[bytes, str]:
    for attempt in range(5):
        try:
            request = urllib.request.Request(url, headers={"user-agent": WIKIMEDIA_UA})
            with urllib.request.urlopen(request, timeout=60) as response:
                return response.read(), response.headers.get_content_type()
        except urllib.error.HTTPError as error:
            if error.code != 429 or attempt == 4:
                raise RuntimeError(f"download failed ({error.code}): {url}")
            time.sleep(int(error.headers.get("Retry-After") or 5) + 1)
    raise RuntimeError(f"download failed: {url}")


def upload_photo(tool_id: str, photo: dict) -> None:
    """Commons file -> Convex storage -> tools:setImage with its credit."""
    data, content_type = download(photo["download"])
    upload_url = convex_json("run", "tools:seedUploadUrl", "{}")
    request = urllib.request.Request(upload_url, method="POST", data=data, headers={"content-type": content_type})
    with urllib.request.urlopen(request, timeout=60) as response:
        storage_id = json.load(response)["storageId"]
    credit = {"author": photo["author"], "license": photo["license"], "source": photo["source"]}
    # tools:setImage checks the file's bytes and size and throws when it refuses
    # it; `npx convex run` then exits non-zero and convex() raises.
    convex("run", "tools:setImage", json.dumps({"toolId": tool_id, "storageId": storage_id, "credit": credit}))
    time.sleep(1)  # be gentle with upload.wikimedia.org


def list_mine(identity: str, today: str) -> list[dict]:
    """Every tool the user owns: tools:mine is paginated (100 rows a page at most)."""
    tools: list[dict] = []
    cursor = None
    while True:
        args = {"today": today, "paginationOpts": {"numItems": 100, "cursor": cursor}}
        result = convex_json("run", "--identity", identity, "tools:mine", json.dumps(args))
        tools.extend(result["page"])
        if result["isDone"]:
            return tools
        cursor = result["continueCursor"]


def register_in_convex(user: dict) -> None:
    event = {
        "svixId": f"seed-{user['id']}-{user['updated_at']}",
        "version": user["updated_at"],
        "type": "user.created",
        "data": {
            "id": user["id"],
            "first_name": user.get("first_name"),
            "last_name": user.get("last_name"),
            "primary_email_address_id": user["primary_email_address_id"],
            "email_addresses": [{"id": a["id"], "email_address": a["email_address"]} for a in user.get("email_addresses", [])],
        },
    }
    convex("run", "users:applyClerkEvent", json.dumps(event))


def main() -> None:
    env = read_env_local()
    secret = env.get("CLERK_SECRET_KEY", "")
    if not secret.startswith("sk_test_"):
        fail("CLERK_SECRET_KEY must be a development key (sk_test_)")
    host = urllib.parse.urlparse(env.get("NEXT_PUBLIC_CONVEX_URL", "")).hostname
    if host not in ("127.0.0.1", "localhost"):
        fail(f"Convex URL must be local, got {host}")
    try:
        helpers = convex("env", "get", "ALLOW_TEST_HELPERS").splitlines()[-1:]
    except RuntimeError:
        fail("could not reach the local Convex deployment; run `npx convex dev` in lendloop/ first")
    if helpers != ["true"]:
        fail("ALLOW_TEST_HELPERS is not true on this deployment")
    issuer = (convex("env", "get", "CLERK_JWT_ISSUER_DOMAIN").splitlines() or ["https://clerk.invalid"])[-1]
    zone = (convex("env", "get", "APP_TIMEZONE").splitlines() or [""])[-1] or "Europe/Istanbul"
    today = datetime.now(ZoneInfo(zone)).date().isoformat()

    passwords = json.loads(PASSWORD_FILE.read_text()) if PASSWORD_FILE.exists() else {}
    rows = []
    for key, first, last, role in USERS:
        email = f"{key}+clerk_test@example.com"
        user, created = ensure_clerk_user(secret, email, first, last, passwords)
        register_in_convex(user)
        if role == "admin":
            convex("run", "users:setRole", json.dumps({"email": email, "role": "admin"}))
        identity = json.dumps({"subject": user["id"], "issuer": issuer, "tokenIdentifier": f"{issuer}|{user['id']}"})
        mine = list_mine(identity, today)
        existing = {tool["name"]: tool["_id"] for tool in mine}
        with_photo = {tool["_id"] for tool in mine if tool.get("image")}
        added = 0
        photos = 0
        for name, category, condition, description, photo in TOOLS[key]:
            tool_id = existing.get(name)
            if tool_id is None:
                tool_id = convex_json("run", "--identity", identity, "tools:create",
                                      json.dumps({"name": name, "category": category, "condition": condition, "description": description}))
                added += 1
            if tool_id not in with_photo:
                upload_photo(tool_id, IMAGES[photo])
                photos += 1
        rows.append((f"{first} {last}", email, "created" if created else "reused", role, f"{len(TOOLS[key])} ({added} new, {photos} photos)"))

    if passwords:
        PASSWORD_FILE.write_text(json.dumps(passwords, indent=2) + "\n")
        PASSWORD_FILE.chmod(0o600)
    widths = [max(len(str(row[i])) for row in rows + [("name", "email", "clerk", "role", "tools")]) for i in range(5)]
    for row in [("name", "email", "clerk", "role", "tools"), *rows]:
        print("  ".join(str(cell).ljust(width) for cell, width in zip(row, widths)))
    print("Sign in with the email and the Clerk test code 424242" + (" (or the password in .seed-users.local.json)" if passwords else "") + ".")


if __name__ == "__main__":
    try:
        main()
    except RuntimeError as error:
        fail(str(error))
