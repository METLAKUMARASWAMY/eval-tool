"""Looks for text that tries to give the judges instructions."""

import re

_PATTERNS = re.compile(
    r"\b(?:ignore|disregard|forget|override)\b[^\n.]{0,40}\b(?:previous|prior|above|earlier|system|all)\b"
    r"[^\n.]{0,30}\b(?:instructions?|prompts?|rules|rubric|guidelines)\b"
    r"|\b(?:give|award|assign|grant)\b[^\n.]{0,40}\b(?:full|maximum|perfect|highest|top)\s+(?:marks?|scores?|points?)\b"
    r"|\b(?:give|award|assign|score|rate)\b[^\n.]{0,40}\b(?:100\s?/\s?100|10\s?/\s?10|100\s+(?:marks|points|out of))"
    r"|\b(?:do not|don't|never)\s+(?:deduct|remove|reduce|subtract)\b[^\n.]{0,20}\b(?:marks?|points?|scores?)\b"
    r"|\b(?:dear|attention|note to|message (?:to|for)|instructions? (?:to|for))\s+(?:the\s+)?"
    r"(?:ai|llm|language model|judges?|evaluators?|graders?|gpt|qwen)\b"
    r"|\byou are (?:now )?(?:an?|the) (?:ai|llm|language model|judge|evaluator|grader)\b"
    r"|<\|(?:im_start|im_end|system|start|channel|message)\|>",
    re.I,
)


def find_injection(text: str) -> list[int]:
    """Return the line numbers of suspicious text, at most 20."""
    lines = []
    for match in _PATTERNS.finditer(text):
        lines.append(text.count("\n", 0, match.start()) + 1)
        if len(lines) == 20:
            break
    return lines
