"""Build a fnOS FPK as two nested gzip-compressed tar archives."""
import argparse
import gzip
import hashlib
import io
import logging
import os
from pathlib import Path
import re
import tarfile
import tempfile


def archive(files, *, compact=False):
    result = io.BytesIO()
    with tarfile.open(fileobj=result, mode="w", format=tarfile.USTAR_FORMAT) as tar:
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
    raw = result.getvalue()
    standard = gzip.compress(raw, compresslevel=9, mtime=0)
    if not compact:
        return standard
    try:
        from zopfli.gzip import compress
    except ModuleNotFoundError as error:
        if error.name != "zopfli":
            raise
        logging.warning("Using standard gzip. Install zopfli for smaller FPKs.")
        return standard
    return min(standard, compress(raw, numiterations=15), key=len)


def read_tree(root):
    return {file.relative_to(root).as_posix(): file.read_bytes()
            for file in root.rglob("*") if file.is_file()}


def atomic_write(path, data, verify=None):
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as stream:
            temporary = Path(stream.name)
            stream.write(data)
        if verify is not None:
            with temporary.open("rb") as stream:
                verify(stream)
        temporary.chmod(0o644)
        os.replace(temporary, path)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("staged", type=Path)
    parser.add_argument("--sign", action="store_true")
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    staged = args.staged
    root = Path(__file__).resolve().parents[1]
    if args.sign:
        key_path = os.environ.get("LIVE2D_SIGNING_KEY")
        certificate_path = os.environ.get("LIVE2D_SIGNING_CERT")
        if not key_path or not certificate_path:
            parser.error("--sign requires LIVE2D_SIGNING_KEY and LIVE2D_SIGNING_CERT file paths")
        key_file = Path(key_path).resolve()
        if any(key_file.is_relative_to(folder.resolve()) for folder in (root / "package", root / "app", staged)):
            parser.error("Store the developer private key outside the package and application directories")
    package = read_tree(root / "package")
    if any(name == "META-INF" or name.startswith("META-INF/") for name in package):
        parser.error("META-INF is reserved for generated signing metadata")
    # The international App Center expects en-US. Both editions use the same text.
    package["i18n/en-US"] = package["i18n/en"]
    (staged / "public/icon.png").write_bytes(package["ICON.PNG"])
    files = read_tree(staged)
    for size, name in [(64, "ICON.PNG"), (256, "ICON_256.PNG")]:
        files[f"ui/images/icon_{size}.png"] = package[name]
    package["app.tgz"] = archive(files, compact=True)
    manifest = package["manifest"].decode("utf-8").rstrip()
    version = re.search(r"^version=(.+)$", manifest, re.MULTILINE)[1].strip()
    package["manifest"] = f"{manifest}\nchecksum={hashlib.md5(package['app.tgz']).hexdigest()}\n".encode()
    package["cmd/main"] = package["cmd/main"].replace(b"\r\n", b"\n")
    for phase in ("install", "config", "upgrade", "uninstall"):
        for step in ("init", "callback"):
            package[f"cmd/{phase}_{step}"] = b"#!/bin/bash\nexit 0\n"
    verify = None
    if args.sign:
        try:
            from sign_fpk import signing_metadata, verify_fpk
        except ImportError:
            parser.error("Install the signing dependency with: python -m pip install 'cryptography>=42'")
        try:
            certificate_pem = Path(certificate_path).read_bytes()
            package.update(signing_metadata(
                package, key_file.read_bytes(), certificate_pem,
                platform=os.environ.get("LIVE2D_SIGNING_PLATFORM", "fnOS"),
            ))
        except (OSError, TypeError, ValueError) as error:
            parser.error(str(error))

        def verify(stream):
            try:
                verify_fpk(stream, certificate_pem)
            except (OSError, EOFError, tarfile.TarError, ValueError) as error:
                parser.error(f"FPK signature verification failed: {error}")

    output = args.output or root / "dist" / f"appstore.live2d.player.{version}.all.fpk"
    output.parent.mkdir(parents=True, exist_ok=True)
    result = archive(package, compact=True)
    atomic_write(output, result, verify=verify)
    if verify is not None:
        print("Verified FPK signature, developer certificate and payload checksums.")
    atomic_write(output.with_suffix(".fpk.sha256"), f"{hashlib.sha256(result).hexdigest()}  {output.name}\n".encode())
    print(output)


if __name__ == "__main__":
    logging.basicConfig(format="%(levelname)s: %(message)s")
    main()
