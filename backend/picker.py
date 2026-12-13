import tkinter as tk
from tkinter import filedialog
import sys

def choose():
    root = tk.Tk()
    root.withdraw()
    root.attributes("-topmost", True)
    path = filedialog.askdirectory(
        parent=root, title="Add a video folder to Reelroom", mustexist=True
    )
    sys.stdout.buffer.write(path.encode("utf8"))
    root.destroy()
