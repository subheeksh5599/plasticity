"""Write the console's list of questions the on-chain model was trained on.

The Talk to Xork page sends a message to the contract only when it matches one of these (the
model reproduces every one word for word); anything else goes to Xork's agent, because off these
phrasings the small model often answers a different question.

    python3 training/chat/topics.py
"""
import json
from pathlib import Path

from corpus import TOPICS

out = Path(__file__).resolve().parents[2] / "dashboard/src/lib/chat-topics.json"
phrasings = sorted({q.strip().lower() for _, _, qs in TOPICS for q in qs})
out.write_text(json.dumps(phrasings, indent=0) + "\n")
print(f"{len(phrasings)} phrasings -> {out}")
