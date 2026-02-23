.PHONY: test lint typecheck all

test:
	PYTHONPATH=src pytest -q

lint:
	PYTHONPATH=src ruff check src tests

typecheck:
	PYTHONPATH=src mypy src

all: lint typecheck test
