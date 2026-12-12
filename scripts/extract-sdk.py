"""Refresh changed SDK files and retain browser test samples."""
from pathlib import Path
import sys
from zipfile import ZipFile


def refresh(cache, archive, name):
    checked = set()
    with ZipFile(archive) as sdk:
        for member in sdk.infolist():
            if member.is_dir():
                continue
            relative = Path(member.filename)
            if relative.parts[0] != name or '..' in relative.parts:
                raise ValueError(member.filename)
            target = cache / relative
            if target.parent not in checked:
                if target.parent.resolve() != target.parent:
                    raise ValueError(f'Unexpected SDK cache directory: {target.parent}')
                target.parent.mkdir(parents=True, exist_ok=True)
                checked.add(target.parent)
            if target.is_symlink():
                raise ValueError(f'Unexpected SDK cache path: {target}')
            data = sdk.read(member)
            try:
                if target.read_bytes() == data:
                    continue
            except FileNotFoundError:
                pass
            target.write_bytes(data)


if __name__ == '__main__':
    _, directory, cubism, cubism_name, motion, motion_name = sys.argv
    refresh(Path(directory), cubism, cubism_name)
    refresh(Path(directory), motion, motion_name)
