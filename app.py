"""Browser shortcut and packaged background service entry point."""
import sys

if __name__ == "__main__":
    if "--pick-folder" in sys.argv:
        from backend.picker import choose
        choose()
    else:
        from backend.server import start
        start()
