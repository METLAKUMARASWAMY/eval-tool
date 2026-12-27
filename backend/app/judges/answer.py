"""The answer format: a JSON schema made from the rubric, and strict checks of what comes back."""

import json
from decimal import Decimal
from typing import Annotated, Any, Literal, NoReturn

from pydantic import (
    AfterValidator,
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Field,
    StringConstraints,
    ValidationError,
)

from app.services.gate import JudgeCriterion


class InvalidAnswer(Exception):
    """The message is shown to the reviewer. It never holds text from the answer."""


def _number(value: object) -> object:
    if isinstance(value, bool) or not isinstance(value, int | Decimal):
        raise ValueError("must be a number")
    if not 0 <= value <= 100:
        raise ValueError("must be from 0 to 100")
    return value


def _one_decimal(value: Decimal) -> Decimal:
    if value * 10 % 1:
        raise ValueError("can have at most one decimal place")
    return value.quantize(Decimal("0.1"))


def _clean(value: object) -> object:
    """Remove what a database cannot store: control characters and broken Unicode."""
    if not isinstance(value, str):
        return value
    value = value.encode("utf-8", "replace").decode()
    return "".join(c for c in value if c in "\n\t" or (ord(c) >= 32 and ord(c) != 127)).strip()


def _text(maximum: int) -> Any:
    limits = StringConstraints(min_length=1, max_length=maximum)
    return Annotated[str, BeforeValidator(_clean), limits]


Mark = Annotated[Decimal, BeforeValidator(_number), AfterValidator(_one_decimal)]
Share = Annotated[Decimal, BeforeValidator(_number), Field(le=1)]
Short, Long, Path = _text(2_000), _text(8_000), _text(1_000)


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Found(_Strict):
    type: Literal["found"]
    file: Path  # type: ignore[valid-type]
    lines: Path  # type: ignore[valid-type]
    quote: Short  # type: ignore[valid-type]


class Missing(_Strict):
    type: Literal["missing"]
    looked_in: Annotated[list[Path], Field(min_length=1, max_length=100)]  # type: ignore[valid-type]


Evidence = Annotated[Found | Missing, Field(discriminator="type")]


class Strength(_Strict):
    reason: Short  # type: ignore[valid-type]
    evidence: Evidence


class Deduction(_Strict):
    marks_lost: Annotated[Mark, Field(gt=0)]
    reason: Short  # type: ignore[valid-type]
    cause: Short  # type: ignore[valid-type]
    evidence: Evidence
    how_to_improve: Short  # type: ignore[valid-type]


class CriterionAnswer(_Strict):
    id: str
    score: Mark
    max: Mark
    strengths: Annotated[list[Strength], Field(max_length=50)]
    deductions: Annotated[list[Deduction], Field(max_length=50)]


class Answer(_Strict):
    criteria: Annotated[list[CriterionAnswer], Field(max_length=50)]
    total: Annotated[Decimal, BeforeValidator(_number)]
    overall_feedback: Long  # type: ignore[valid-type]
    confidence: Share

    @property
    def real_total(self) -> Decimal:
        """Added up here. The judge's own total is ignored."""
        return sum((c.score for c in self.criteria), Decimal("0.0"))


def criterion_key(index: int) -> str:
    return f"c{index + 1}"


def json_schema(criteria: tuple[JudgeCriterion, ...]) -> dict[str, Any]:
    def thing(**fields: Any) -> dict[str, Any]:
        return {
            "type": "object",
            "properties": fields,
            "required": list(fields),
            "additionalProperties": False,
        }

    text, number = {"type": "string"}, {"type": "number"}
    evidence = {
        "anyOf": [
            thing(type={"type": "string", "enum": ["found"]}, file=text, lines=text, quote=text),
            thing(
                type={"type": "string", "enum": ["missing"]},
                looked_in={"type": "array", "items": text},
            ),
        ]
    }
    strength = thing(reason=text, evidence=evidence)
    deduction = thing(
        marks_lost=number, reason=text, cause=text, evidence=evidence, how_to_improve=text
    )
    criterion = thing(
        id={"type": "string", "enum": [criterion_key(i) for i in range(len(criteria))]},
        score=number,
        max=number,
        strengths={"type": "array", "items": strength},
        deductions={"type": "array", "items": deduction},
    )
    return thing(
        criteria={"type": "array", "items": criterion},
        total=number,
        overall_feedback=text,
        confidence=number,
    )


def _no_constant(_: str) -> NoReturn:
    raise ValueError("not a number")


def parse(text: str, criteria: tuple[JudgeCriterion, ...]) -> Answer:
    try:
        data = json.loads(text, parse_float=Decimal, parse_constant=_no_constant)
    except (ValueError, ArithmeticError, RecursionError):
        raise InvalidAnswer("The answer was not valid JSON.") from None
    try:
        answer = Answer.model_validate(data)
    except ValidationError as error:
        first = error.errors(include_input=False, include_url=False, include_context=False)[0]
        # Field names from the answer itself are not repeated, only their number in the list.
        known = {*Answer.model_fields, *CriterionAnswer.model_fields, *Deduction.model_fields}
        known |= {*Found.model_fields, *Missing.model_fields}
        place = ".".join(str(p) for p in first["loc"] if isinstance(p, int) or p in known)
        raise InvalidAnswer(f"Wrong format at {place or 'the top level'}.") from None

    expected = {criterion_key(i): c for i, c in enumerate(criteria)}
    if sorted(c.id for c in answer.criteria) != sorted(expected):
        raise InvalidAnswer("The answer does not have every criterion of the rubric exactly once.")
    answer.criteria.sort(key=lambda c: list(expected).index(c.id))
    for item in answer.criteria:
        name, maximum = expected[item.id].name, expected[item.id].max_marks
        if item.max != maximum or item.score > maximum:
            raise InvalidAnswer(f"{name}: the marks do not fit the maximum in the rubric.")
        if item.score < maximum and not item.deductions:
            raise InvalidAnswer(f"{name}: marks were lost without an explanation.")
        if item.score + sum((d.marks_lost for d in item.deductions), Decimal(0)) != maximum:
            raise InvalidAnswer(f"{name}: the score and the lost marks do not add up.")
    return answer
