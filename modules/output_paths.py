"""Where generated documents may be written, and with which permissions.

Résumés and cover letters carry the user's name, contact details and work
history. They are written only inside the app's ``output/`` folder (or a
temporary folder for one-off exports and checks), never to a path built from
job data, and on POSIX systems they are readable by the owner only.
"""

import contextlib
import os
import tempfile
from pathlib import Path

_PRIVATE_DIR_MODE = 0o700
_PRIVATE_FILE_MODE = 0o600


def _allowed_roots() -> list[Path]:
    import config

    return [Path(config.OUTPUT_DIR).resolve(), Path(tempfile.gettempdir()).resolve()]


def _is_within(path: Path, root: Path) -> bool:
    try:
        path.relative_to(root)
    except ValueError:
        return False
    return True


def safe_output_path(output_path: str | os.PathLike[str]) -> Path:
    """The resolved path, or ValueError when it is not inside ``OUTPUT_DIR`` or the temp folder.

    ``..`` segments and symlinks are resolved first, so a name such as
    ``output/resume_Acme/../../x.docx`` is judged by where it really lands.
    """
    resolved = Path(output_path).resolve()
    if not any(_is_within(resolved, root) for root in _allowed_roots()):
        raise ValueError(f"Refusing to write outside the output folder: {output_path!s}")
    return resolved


def make_private_dir(path: Path) -> None:
    """Create ``path`` (and parents) and restrict it to the owner where the OS supports modes."""
    path.mkdir(parents=True, exist_ok=True)
    restrict(path, _PRIVATE_DIR_MODE)


def restrict(path: Path, mode: int = _PRIVATE_FILE_MODE) -> None:
    """chmod on POSIX; Windows ignores POSIX modes, so nothing is done there."""
    if os.name == "nt":
        return
    with contextlib.suppress(OSError):
        os.chmod(path, mode)


def prepare_output_file(output_path: str | os.PathLike[str]) -> Path:
    """Validate ``output_path`` and create its folder (owner-only inside ``OUTPUT_DIR``)."""
    resolved = safe_output_path(output_path)
    import config

    output_root = Path(config.OUTPUT_DIR).resolve()
    if _is_within(resolved, output_root):
        make_private_dir(output_root)
        if resolved.parent != output_root:
            make_private_dir(resolved.parent)
    else:
        resolved.parent.mkdir(parents=True, exist_ok=True)
    return resolved
