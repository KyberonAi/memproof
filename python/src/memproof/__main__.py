"""Allow running memproof as: python -m memproof"""
from .cli import main
import sys

sys.exit(main())
