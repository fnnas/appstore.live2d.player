"""Build a fnOS FPK as two nested gzip-compressed tar archives."""
import gzip
import hashlib
import io
from pathlib import Path
import re
import sys
import tarfile


def archive(files):
    result = io.BytesIO()
    with gzip.GzipFile(fileobj=result, mode="wb", mtime=0) as compressed:
        with tarfile.open(fileobj=compressed, mode="w", format=tarfile.USTAR_FORMAT) as tar:
            parents = {part.as_posix() for name in files for part in Path(name).parents if part != Path(".")}
            for name in sorted(parents):
                info = tarfile.TarInfo(name)
                info.type, info.mode = tarfile.DIRTYPE, 0o755
                tar.addfile(info)
            for name, data in sorted(files.items()):
                info = tarfile.TarInfo(name)
                info.size = len(data)
                info.mode = 0o755 if name.startswith("cmd/") else 0o644
                tar.addfile(info, io.BytesIO(data))
    return result.getvalue()


def read_tree(root):
    return {file.relative_to(root).as_posix(): file.read_bytes()
            for file in root.rglob("*") if file.is_file()}


def main():
    staged = Path(sys.argv[1])
    root = Path(__file__).resolve().parents[1]
    package = read_tree(root / "package")
    # The international App Center expects en-US. Both editions use the same text.
    package["i18n/en-US"] = package["i18n/en"]
    (staged / "public/icon.png").write_bytes(package["ICON.PNG"])
    files = read_tree(staged)
    for size, name in [(64, "ICON.PNG"), (256, "ICON_256.PNG")]:
        files[f"ui/images/icon_{size}.png"] = package[name]
    package["app.tgz"] = archive(files)
    manifest = package["manifest"].decode("utf-8").rstrip()
    version = re.search(r"^version=(.+)$", manifest, re.MULTILINE)[1].strip()
    package["manifest"] = f"{manifest}\nchecksum={hashlib.md5(package['app.tgz']).hexdigest()}\n".encode()
    package["cmd/main"] = package["cmd/main"].replace(b"\r\n", b"\n")
    for phase in ("install", "config", "upgrade", "uninstall"):
        for step in ("init", "callback"):
            package[f"cmd/{phase}_{step}"] = b"#!/bin/bash\nexit 0\n"
    output = root / "dist" / f"appstore.live2d.player.{version}.all.fpk"
    output.parent.mkdir(exist_ok=True)
    result = archive(package)
    output.write_bytes(result)
    output.with_suffix(".fpk.sha256").write_bytes(f"{hashlib.sha256(result).hexdigest()}  {output.name}\n".encode())
    print(output)


if __name__ == "__main__":
    main()
