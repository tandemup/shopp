#bash copiar-shopp.sh ~/Downloads/shopp-json-cambios.zip
#bash copiar-shopp.sh ~/Downloads/shopp-json-cambios
#bash copiar-shopp.sh ~/Downloads/shopp-json-cambios.zip --ver

#!/usr/bin/env bash
set -euo pipefail
# Uso desde la raíz de Shopp: bash copiar-shopp.sh archivo.zip [--ver]
command -v python3 >/dev/null || { echo "Se necesita Python 3.8 o posterior." >&2; exit 1; }
exec python3 - "$@" <<'PYTHON'
"""Aplica un ZIP o una carpeta de cambios desde la raíz de Shopp. Solo requiere Python 3.8+."""
import argparse
import filecmp
import json
import os
from pathlib import Path
import shutil
import stat
import tempfile
import unicodedata
import zipfile


def main():
    parser = argparse.ArgumentParser(prog="copiar-shopp.sh", description=__doc__)
    parser.add_argument("origen", type=Path, help="ZIP o carpeta de cambios")
    parser.add_argument("--destino", type=Path, default=Path.cwd(), help="Raíz de Shopp")
    parser.add_argument("--ver", action="store_true", help="Mostrar cambios sin aplicarlos")
    parser.add_argument("--quitar-raiz", action="store_true", help="Quitar una carpeta envolvente de nombre arbitrario")
    args = parser.parse_args()
    root = args.destino.resolve()
    manifest = root / "package.json"
    if not manifest.is_file() or json.loads(manifest.read_text(encoding="utf-8-sig")).get("name") != "shopp":
        parser.error("Ejecuta el script desde la raíz de Shopp o indica --destino.")
    print("Proyecto", root)
    source = args.origen.resolve(strict=True)
    with tempfile.TemporaryDirectory() as tmp:
        if source.is_dir():
            if source == root or source in root.parents:
                parser.error("La carpeta de origen contiene el proyecto.")
            package = Path(tmp) / "entrada.zip"
            with zipfile.ZipFile(package, "w") as out:
                for base, folders, files in os.walk(source, onerror=raise_error):
                    folders[:] = [f for f in folders if f.casefold() not in (".git", "node_modules", ".expo", "__macosx")]
                    for name in folders + files:
                        path = Path(base) / name
                        if path.is_symlink() or not (path.is_dir() or path.is_file()):
                            raise ValueError(f"Entrada no admitida {path}")
                        if path.resolve() == package:
                            raise ValueError("El origen contiene la carpeta temporal.")
                        out.write(path, str(path.relative_to(source)))
        else:
            package = source
        with zipfile.ZipFile(package) as archive:
            apply_update(args, root, archive, Path(tmp) / "contenido")


def raise_error(error):
    raise error


def apply_update(args, root, archive, tmp):
    entries = []
    for info in archive.infolist():
        parts = info.filename.rstrip("/").split("/")
        if any(not p or p in (".", "..") or "\\" in p or ":" in p or
               any(ord(c) < 32 for c in p) for p in parts):
            raise ValueError(f"Ruta no válida {info.filename!r}")
        if any(p in ("__MACOSX", ".DS_Store") or p.startswith("._") for p in parts):
            continue
        if stat.S_ISLNK(info.external_attr >> 16):
            raise ValueError(f"Enlace simbólico en el ZIP {info.filename}")
        entries.append((parts, info))
    roots = {parts[0] for parts, _ in entries}
    if args.quitar_raiz and (len(roots) != 1 or any(len(p)==1 and not i.is_dir() for p,i in entries)):
        parser.error("El ZIP debe tener una única carpeta envolvente.")
    strip = args.quitar_raiz or (len(roots)==1 and next(iter(roots)) in ("shopp", "shopp-main", "shopp-develop"))
    files, dirs, seen = [], set(), set()
    for parts, info in entries:
        if strip:
            parts = parts[1:]
        if not parts:
            continue
        rel = Path(*parts)
        names = [unicodedata.normalize("NFC", p).casefold() for p in parts]
        if any(n in (".git", "node_modules", ".expo", ".env") or
               (n.startswith(".env.") and n not in (".env.example", ".env.sample")) for n in names):
            print("Protegido", rel)
            continue
        key = tuple(names)
        if key in seen:
            raise ValueError(f"Ruta repetida {rel}")
        seen.add(key)
        dst = root / rel
        for k in range(1, len(parts)+1):
            path = root.joinpath(*parts[:k])
            if path.is_symlink():
                raise ValueError(f"Destino con enlace simbólico {path}")
        if dst == args.origen.resolve() and not info.is_dir():
            raise ValueError("El ZIP intenta sobrescribirse.")
        src = Path(tmp) / rel
        if info.is_dir():
            src.mkdir(parents=True, exist_ok=True)
            dirs.add(dst)
            continue
        src.parent.mkdir(parents=True, exist_ok=True)
        with archive.open(info) as inp, src.open("xb") as out:
            shutil.copyfileobj(inp, out)
        if dst.exists() and not dst.is_file():
            raise ValueError(f"El destino no es un fichero {dst}")
        if dst.exists() and filecmp.cmp(src, dst, shallow=False):
            continue
        mode = (dst.stat().st_mode & 0o777) if dst.exists() else (0o755 if info.external_attr >> 16 & 0o111 else 0o644)
        files.append((rel, src, mode, dst.exists()))
        dirs.add(dst.parent)
    dirs = {d for p in dirs for d in (p, *p.parents) if root in d.parents}
    for d in dirs:
        if d.exists() and not d.is_dir():
            raise ValueError(f"Se esperaba una carpeta {d}")
    missing = sorted((d for d in dirs if not d.exists()), key=lambda d: len(d.parts))
    for d in missing:
        print("Crear carpeta", d.relative_to(root))
    for rel, _, _, exists in files:
        print("Actualizar" if exists else "Crear", rel)
    print(f"{len(files)} ficheros con cambios, {len(missing)} carpetas nuevas.")
    if args.ver or not (files or missing):
        return
    if any(exists for _, _, _, exists in files):
        backup = Path(tempfile.mkdtemp(prefix="shopp-respaldo-", dir=str(root.parent)))
        print("Copia de los originales", backup)
        for rel, _, _, exists in files:
            if exists:
                (backup / rel).parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(root / rel, backup / rel)
    for directory in missing:
        directory.mkdir(exist_ok=True)
    for rel, src, mode, _ in files:
        dst = root / rel
        with tempfile.NamedTemporaryFile(dir=dst.parent, delete=False) as temp:
            name = Path(temp.name)
        try:
            shutil.copyfile(src, name)
            name.chmod(mode)
            os.replace(name, dst)
        finally:
            name.unlink(missing_ok=True)
    print("Cambios aplicados.")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, RuntimeError, zipfile.BadZipFile) as exc:
        raise SystemExit(f"Error: {exc}")
PYTHON
