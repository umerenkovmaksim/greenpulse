"""Generate a standalone Dockerfile for Coolify from a restricted list of project files."""

from pathlib import Path
import base64
import hashlib
import lzma
import io
import subprocess
import tarfile

here = Path(__file__).resolve().parent
repo = here.parents[1]


def tracked(folder):
    return [p for p in subprocess.check_output(
        ["git", "ls-files", "--cached", "--others", "--exclude-standard", folder], cwd=repo, text=True
    ).splitlines() if (repo / p).is_file()]


def bundle(files):
    stream = io.BytesIO()
    with tarfile.open(fileobj=stream, mode="w") as archive:
        for name, value in sorted(files.items()):
            data = value.encode()
            entry = tarfile.TarInfo(name)
            entry.size = len(data)
            entry.mode = 0o644
            archive.addfile(entry, io.BytesIO(data))
    return base64.b64encode(lzma.compress(stream.getvalue(), preset=9)).decode()


def read(root, names):
    return {name: (repo / root / name).read_text() for name in names}


ui = read(
    "frontend",
    ["index.html", "tsconfig.json", "vite.config.ts"]
    + [
        p.removeprefix("frontend/")
        for p in tracked("frontend/src")
        if p.endswith((".ts", ".tsx", ".css")) and ".test." not in p
    ],
)
app = read(
    "backend",
    ["manage.py"]
    + [
        p.removeprefix("backend/")
        for p in tracked("backend/core") + tracked("backend/config")
        if p.endswith(".py") and "/tests/" not in p
    ],
)
app.update(read("infra/coolify", ["start.sh", "broker.conf", "web.conf"]))
app["config/settings.py"] += """
ALLOWED_HOSTS = ["greenpulse.umerenkov.dev","127.0.0.1","localhost"]
CSRF_TRUSTED_ORIGINS = ["https://greenpulse.umerenkov.dev"]
SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
SESSION_COOKIE_SECURE = True
CSRF_COOKIE_SECURE = True
"""
for path in ("core/views/resources/connections.py", "core/iot/transport.py"):
    app[path] = (
        app[path]
        .replace("mqtt://broker:1883", "mqtt://127.0.0.1:1883")
        .replace('hostname="broker"', 'hostname="127.0.0.1"')
        .replace('"0.0.0.0", 9080', '"127.0.0.1", 9080')
    )
# During a rolling release the old workers hold these session locks until
# the new web process becomes healthy. New workers must wait for handover.
for command in ("simulate", "telemetry"):
    path = f"core/management/commands/{command}.py"
    assert "SELECT pg_try_advisory_lock(" in app[path]
    app[path] = app[path].replace(
        "SELECT pg_try_advisory_lock(", "SELECT true FROM pg_advisory_lock("
    )
path = "core/management/commands/seed_demo.py"
assert 'os.environ["DEMO_PASSWORD"]' in app[path]
app[path] = app[path].replace(
    'os.environ["DEMO_PASSWORD"]', 'os.environ["GP_PASSWORD_" + role.upper()]'
)
template = (here / "Dockerfile.in").read_text()
packages = bundle(read("frontend", ["package.json", "package-lock.json"]))


# Coolify encodes all build variables into one command. Keep the two
# archives together well below the Linux single-argument limit after encoding.
archive = bundle(app)
split_at = max(0, 86000 - len(packages))
api_env, api_tail = archive[:split_at], archive[split_at:]


def chunks(files):
    encoded = bundle(files)
    return "\n".join(
        f"RUN echo '{encoded[n : n + 30000]}' >> /tmp/ui.b64"
        for n in range(0, len(encoded), 30000)
    )


if __name__ == "__main__":
    import sys

    if "--app" in sys.argv:
        print(api_env)
    elif "--lock" in sys.argv:
        print(packages)
    else:
        print(
            template.replace(
                "@LOCK_HASH@", hashlib.sha256(packages.encode()).hexdigest()
            )
            .replace("@UI@", chunks(ui))
            .replace("@APP_TAIL@", api_tail)
            .replace("@APP_HASH@", hashlib.sha256(archive.encode()).hexdigest())
            .replace("@REQ@", bundle(read("backend", ["requirements.txt"])))
        )
