#!/usr/bin/env python3
"""Retire the Calibre stacks in this homelab. Preview by default."""

import argparse
import json
import pwd
import re
import shutil
import subprocess
import ssl
import sys
import tomllib
from pathlib import Path
from urllib.request import urlopen
from xml.etree import ElementTree

HOSTS = re.compile(r"(?<![\w.-])(?:dev-)?calibre\.home\.local\.?(?![\w.-])", re.I)
CONTAINERS = {"calibre", "calibre-web", "calibre-web-automated", "calibre-samba",
              "dev-calibre", "dev-calibre-web", "dev-calibre-web-automated", "dev-calibre-samba"}
PROJECTS = {"calibre", "dev-calibre", "calibre-dev"}
IMAGES = ("crocodilestick/calibre-web-automated:", "linuxserver/calibre-web:",
          "lscr.io/linuxserver/calibre-web:", "linuxserver/calibre:",
          "lscr.io/linuxserver/calibre:", "dperson/samba:")


def docker(*args):
    return subprocess.check_output(["docker", *args], text=True).splitlines()


def containers():
    ids = docker("ps", "-aq")
    return json.loads("\n".join(docker("inspect", *ids))) if ids else []


def project(item):
    return (item["Config"].get("Labels") or {}).get("com.docker.compose.project")


def under(path, roots):
    return bool(path) and any(Path(path).resolve().is_relative_to(root) for root in roots)


def without_dns_records(path, content):
    if path.name == "custom.list":
        lines = []
        for line in content.splitlines(keepends=True):
            records, separator, comment = line.partition("#")
            fields = records.split()
            names = fields[1:]
            kept = [name for name in names if not HOSTS.fullmatch(name)]
            if kept == names:
                lines.append(line)
            elif kept:
                suffix = f" {separator}{comment.rstrip()}" if separator else ""
                lines.append(" ".join([fields[0], *kept]) + suffix + "\n")
        return "".join(lines)
    config = tomllib.loads(content)
    for key in ("hosts", "cnameRecords"):
        for record in config.get("dns", {}).get(key, []):
            if HOSTS.search(record):
                content, count = re.subn(
                    r'(?m)^[ \t]*"' + re.escape(record) + r'"[ \t]*,?[ \t]*(?:\r?\n|$)', "", content
                )
                if not count:
                    raise ValueError(f"Review the DNS record layout in {path}")
    updated = tomllib.loads(content)
    for key in ("hosts", "cnameRecords"):
        if any(HOSTS.search(record) for record in updated.get("dns", {}).get(key, [])):
            raise ValueError(f"Unremoved Calibre DNS record in {path}")
    return content


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    actions = parser.add_mutually_exclusive_group()
    actions.add_argument("--prepare", action="store_true", help="Remove checkout references so Bombadil can be redeployed")
    actions.add_argument("--apply", action="store_true", help="Permanently delete the listed Calibre data and backups")
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[2],
                        help="Work directory containing Apps, Data and Backups")
    parser.add_argument("--opds-url", default="https://books.home.local/opds")
    parser.add_argument("--ca-file", help="CA certificate for a private HTTPS certificate")
    args = parser.parse_args()
    root = args.root.resolve(strict=True)
    if not (root / "Apps/scripts/deploy.sh").is_file() or not (root / "Data").is_dir():
        parser.error(f"{root} does not contain the expected homelab layout")

    checkouts = [root / "Apps", root / ":qa"]
    data = [root / "Data/calibre", root / "Data/dev/calibre"]
    data_roots = [path.resolve() for path in data]
    tools = root / "bombadil/backend/data/dev/tools/calibre"
    trees = [*data, tools, root / "Backups/calibre", root / "Backups/configs/calibre",
             *(checkout / "services/calibre" for checkout in checkouts)]
    user_bin = Path(pwd.getpwuid(root.stat().st_uid).pw_dir) / ".local/bin"
    tool_links = [path for path in user_bin.glob("*")
                  if path.is_symlink() and under(str(path), [tools])]
    edits = {}

    def edit(path, transform):
        if path.is_file():
            if path.is_symlink() or not path.resolve().is_relative_to(root):
                raise ValueError(f"Unexpected configuration path {path}")
            original = path.read_text()
            modified = transform(original)
            if modified != original:
                edits[path] = modified

    def without_calibre_mounts(content):
        return "".join(
            line for line in content.splitlines(keepends=True)
            if not re.match(r"\s*(?:-\s+\$\{CALIBRE_BIND_SOURCE:|CALIBRE_(?:LIBRARY_PATH|BIND_SOURCE|BIND_TARGET):)", line)
        )

    for checkout in checkouts:
        for filename in ("deploy.sh", "backup.sh"):
            edit(checkout / "scripts" / filename, lambda content: re.sub(
                r'(?m)^((?:SERVICES|ALL_SERVICES|SQLITE_SERVICES)="[^"\n]*")$',
                lambda match: re.sub(r' calibre(?= |")', "", match[0]), content))
        for path in (checkout / "apps/reading-tracker").glob("*compose*.y*ml"):
            edit(path, without_calibre_mounts)
        for path in [checkout / ".env", *(checkout / "apps/reading-tracker").glob(".env*")]:
            edit(path, lambda content: re.sub(
                r"(?m)^\s*(?:export\s+)?CALIBRE_(?:LIBRARY_PATH|BIND_SOURCE|BIND_TARGET)=[^\n]*\n?", "", content))

    for path in (root / "Backups/configs/reading-tracker").glob("*/**/*compose*.y*ml"):
        edit(path, without_calibre_mounts)

    if args.prepare:
        for path, content in edits.items():
            print(f"Update       {path}")
            path.write_text(content)
        print("Deploy the OPDS-enabled Bombadil build and recreate its backend before running --apply.")
        return

    pihole_dirs = [root / "Data/pihole/etc-pihole", root / "Data/dev/pihole/etc-pihole"]
    for directory in pihole_dirs:
        for path in [directory / "pihole.toml", directory / "hosts/custom.list",
                     *(directory / "config_backups").glob("pihole.toml.*")]:
            edit(path, lambda content: without_dns_records(path, content))

    mount_targets = [Path(re.sub(r"\\([0-7]{3})", lambda match: chr(int(match[1], 8)), line.split()[4]))
                     for line in Path("/proc/self/mountinfo").read_text().splitlines()]
    for path in trees:
        if any(target.is_relative_to(path.resolve()) for target in mount_targets):
            raise ValueError(f"Unmount filesystems under {path} before retiring Calibre")
        if path.is_symlink() or not path.resolve().is_relative_to(root):
            raise ValueError(f"Unexpected removal path {path}")
        if path.exists():
            print(f"Delete tree  {path}")
    for path in tool_links:
        print(f"Unlink       {path}")
    for path in edits:
        print(f"Update       {path}")

    try:
        inventory = containers()
    except (OSError, subprocess.CalledProcessError):
        if args.apply:
            raise
        print("Docker inventory unavailable. Repeat the preview with Docker access.")
        return

    targets = [item for item in inventory
               if project(item) in PROJECTS or item["Name"].lstrip("/") in CONTAINERS]
    remaining = [item for item in inventory if item not in targets]
    blockers = [item["Name"] for item in remaining
                if any(under(mount.get("Source"), data_roots) for mount in item["Mounts"])]
    for item in targets:
        print(f"Remove container {item['Name']}")
    if blockers:
        print(f"Calibre data still mounted by {', '.join(blockers)}. Deploy OPDS and recreate these containers without the Calibre mount first.")

    carried_images = {item["Image"] for item in remaining}
    retired_images = {item["Image"] for item in targets}
    images = [reference for line in docker("image", "ls", "--no-trunc", "--format", "{{.Repository}}:{{.Tag}} {{.ID}}")
              for reference, image_id in [line.rsplit(" ", 1)]
              if reference.startswith(IMAGES) and image_id not in carried_images
              and (image_id in retired_images or not reference.startswith("dperson/samba:"))]
    labels = "{{.Name}} {{.Scope}} {{.Driver}} {{.Label \"com.docker.compose.project\"}}"
    networks = [fields[0] for line in docker("network", "ls", "--format", labels)
                if len(fields := line.split()) == 4 and fields[3] in PROJECTS
                and fields[0] != "docker-services"]
    volumes = [name for name in docker("volume", "ls", "-q")
               if (details := json.loads("\n".join(docker("volume", "inspect", name)))[0])
               and (details.get("Labels") or {}).get("com.docker.compose.project") in PROJECTS
               and not any(mount.get("Name") == name for item in remaining for mount in item["Mounts"])]
    for kind, resources in (("network", networks), ("volume", volumes), ("image tag", images)):
        for resource in resources:
            print(f"Remove {kind} {resource}")

    if not args.apply:
        return
    if blockers:
        raise ValueError("Calibre data is still mounted by another container")
    tls = ssl.create_default_context(cafile=args.ca_file)
    with urlopen(args.opds_url, timeout=10, context=tls) as response:
        feed = ElementTree.fromstring(response.read())
        if (feed.tag != "{http://www.w3.org/2005/Atom}feed"
                or feed.findtext("{http://www.w3.org/2005/Atom}title") != "Bombadil"):
            raise ValueError(f"Expected the Bombadil OPDS feed at {args.opds_url}")

    for item in targets:
        docker("rm", "-f", "-v", item["Id"])
    for name in networks:
        docker("network", "rm", name)
    for name in volumes:
        docker("volume", "rm", name)
    for reference in images:
        docker("image", "rm", reference)

    dns_roots = [path.resolve() for path in pihole_dirs]
    dns_changed = any(under(str(path), dns_roots) for path in edits)
    dns_containers = [item["Id"] for item in remaining if dns_changed and item["State"]["Running"]
                      and any(under(mount.get("Source"), dns_roots) and mount["Destination"] == "/etc/pihole"
                              for mount in item["Mounts"])]
    stopped = []
    try:
        for container_id in dns_containers:
            docker("stop", container_id)
            stopped.append(container_id)
        for path, content in edits.items():
            if under(str(path), dns_roots):
                # Pi-hole may have written its configuration during shutdown.
                content = without_dns_records(path, path.read_text())
            path.write_text(content)
    finally:
        for container_id in stopped:
            docker("start", container_id)
    for path in tool_links:
        path.unlink(missing_ok=True)
    for path in trees:
        if path.is_dir():
            shutil.rmtree(path)
    print("Calibre retirement complete.")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, ElementTree.ParseError, subprocess.CalledProcessError) as exc:
        sys.exit(f"Retirement stopped: {exc}")
