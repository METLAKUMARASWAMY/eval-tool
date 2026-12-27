import json
import secrets
from pathlib import Path

from flask import Flask, abort, jsonify, make_response, request

server = Flask(__name__)
STORAGE = Path("polls.json")


def load():
    return json.loads(STORAGE.read_text()) if STORAGE.exists() else {}


def save(polls):
    STORAGE.write_text(json.dumps(polls, indent=2))


def instant_runoff(ballots):
    """Remove the weakest option until one has more than half of the votes."""
    rounds = []
    ballots = [list(b) for b in ballots if b]
    while ballots:
        counts = {}
        for ballot in ballots:
            counts[ballot[0]] = counts.get(ballot[0], 0) + 1
        rounds.append(counts)
        winner = max(counts, key=counts.get)
        if counts[winner] * 2 > len(ballots) or len(counts) == 1:
            return winner, rounds
        loser = min(counts, key=counts.get)
        ballots = [[o for o in ballot if o != loser] for ballot in ballots]
        ballots = [b for b in ballots if b]
    return None, rounds


@server.route("/polls", methods=["POST"])
def new_poll():
    question, options = request.json.get("question"), request.json.get("options", [])
    if not question or len(set(options)) < 2:
        abort(400, "A poll needs a question and two different options")
    polls = load()
    code = secrets.token_urlsafe(5)
    polls[code] = {"question": question, "options": options, "ballots": {}}
    save(polls)
    return {"code": code}, 201


@server.route("/polls/<code>/vote", methods=["PUT"])
def vote(code):
    polls = load()
    if code not in polls:
        abort(404)
    order = [o for o in request.json["order"] if o in polls[code]["options"]]
    voter = request.cookies.get("voter") or secrets.token_hex(12)
    polls[code]["ballots"][voter] = order
    save(polls)
    answer = make_response("", 204)
    answer.set_cookie("voter", voter, httponly=True, samesite="Lax")
    return answer


@server.route("/polls/<code>/result")
def result(code):
    poll = load().get(code) or abort(404)
    winner, rounds = instant_runoff(poll["ballots"].values())
    return jsonify(question=poll["question"], winner=winner, rounds=rounds)


@server.errorhandler(400)
@server.errorhandler(404)
def problem(error):
    return jsonify(error=error.description), error.code


if __name__ == "__main__":
    server.run(host="0.0.0.0", port=5050)
