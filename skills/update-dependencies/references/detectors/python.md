# Python

Exact pins (`name==1.2.3`) in `requirements*.txt` and `pyproject.toml` are planned from PyPI upload times. Lock tools are reported for you to drive:

- uv: `uv lock --upgrade-package <name>` then `uv sync`; set `exclude-newer` in `pyproject.toml` (`[tool.uv]`) to a date at least 7 days back for the age rule.
- After `uv lock --upgrade-package`, read every line it prints. To satisfy a new bound uv may move the parent package down; that is a downgrade, not a fix. Raise the parent's lower bound in `pyproject.toml` so it cannot.
- uv, a security fix younger than the window: `exclude-newer-package = { <name> = "<date>" }` next to `exclude-newer`, with a comment that says why and when it can go. It must be in the file: with a command line flag the next plain `uv lock` undoes the fix.
- Test in a second environment (`UV_PROJECT_ENVIRONMENT=<dir> uv sync --frozen`) and compare its output with the current one before touching the environment a running service uses.
- Poetry: `poetry update <name>`. pip-tools: `pip-compile --upgrade-package <name>`.
- Never run `pip install` against the system interpreter; use the project's virtual environment.
- Verify with the project's tests (`pytest`, `tox`, or what the README names).
