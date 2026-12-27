/** Made-up data for design previews only. Not included in normal builds. */
import type { Judge } from "@/components/ui/badge";
import type { Criterion, CriterionResult, Evidence, ReviewData, Round, Strength } from "@/features/review/types";
import { sumMarks, toTenths } from "@/lib/marks";

const files: Record<string, string> = {
  "README.md": `# Canteen Queue

Order food from the campus canteen and collect it when it is ready.

## Run it

    pip install -r requirements.txt
    flask --app src/app run

## What works

- Browse the menu
- Place an order
- See your place in the queue`,
  "src/app.py": `from flask import Flask, jsonify, request

from src.menu import MENU
from src.pay import pay
from src.store import orders, save_order

app = Flask(__name__)


@app.get("/menu")
def menu():
    return jsonify(MENU)


@app.post("/orders")
def submit_order():
    data = request.get_json()
    items = data["items"]
    total = 0
    for item in items:
        total = total + MENU[item]["price"]
    if pay(data["student_id"], total):
        order = save_order(data["student_id"], items, total)
        return jsonify(order), 201
    return jsonify({"error": "payment failed"}), 402


@app.get("/orders/<int:order_id>")
def order_status(order_id):
    order = orders[order_id]
    ahead = 0
    for other in orders.values():
        if other["status"] == "WAITING":
            if other["id"] < order_id:
                ahead = ahead + 1
    return jsonify({"status": order["status"], "ahead": ahead})`,
  "src/pay.py": `"""Payments for the canteen."""

import logging

log = logging.getLogger(__name__)


def pay(student_id, amount):
    """Charge the student's campus card."""
    # The card service was not ready during the hackathon.
    log.info("pay %s %s", student_id, amount)
    return True`,
  "src/store.py": `from itertools import count

orders = {}
_ids = count(1)


def save_order(student_id, items, total):
    order = {
        "id": next(_ids),
        "student_id": student_id,
        "items": items,
        "total": total,
        "status": "WAITING",
    }
    orders[order["id"]] = order
    return order`,
  "tests/test_orders.py": `from src.app import app


def test_place_order():
    client = app.test_client()
    body = {"student_id": "s1", "items": ["tea"]}
    assert client.post("/orders", json=body).status_code == 201`,
};

const criteria: Criterion[] = [
  { id: "problem_fit", name: "Problem fit", max: 20, description: "How well the project answers the problem statement: shorter canteen queues for students." },
  { id: "functionality", name: "Functionality", max: 25, description: "The main features work from start to finish, including when something goes wrong." },
  { id: "code_quality", name: "Code quality", max: 20, description: "Clear structure, readable code and sensible error handling." },
  { id: "innovation", name: "Innovation", max: 15, description: "An original idea or a clever use of technology." },
  { id: "testing", name: "Testing", max: 10, description: "Automated tests cover the important behaviour." },
  { id: "documentation", name: "Documentation", max: 10, description: "Someone new can understand and run the project." },
];

const found = (file: string, from: number, to: number, quote: string, valid = true): Evidence => ({ type: "found", file, from, to, quote, valid });
const missing = (...lookedIn: string[]): Evidence => ({ type: "missing", lookedIn, valid: true });

/** [marks lost in round 1, marks lost in round 2, reason, cause, evidence, how to improve] */
type Loss = [number, number, string, string, Evidence, string];
interface Opinion { strengths: Strength[]; losses: Loss[] }

const queuePlace: Strength = { reason: "Students can see how many orders are ahead of them", evidence: found("src/app.py", 28, 36, `"ahead": ahead`) };
const opinions: Record<Judge, Record<string, Opinion>> = {
  A: {
    problem_fit: { strengths: [queuePlace], losses: [[4.5, 4, "No collection time", "The problem statement asks for an estimated collection time, but only a queue position is returned.", found("src/app.py", 36, 36, `"ahead": ahead`), "Estimate the time from the items in the orders ahead."]] },
    functionality: {
      strengths: [{ reason: "An order can be placed and tracked", evidence: found("src/app.py", 15, 25, "def submit_order():") }],
      losses: [
        [5, 5, "Payment is not real", "pay() always returns True, so an order is accepted even when nothing was paid.", found("src/pay.py", 8, 12, "return True"), "Connect a payment service and handle a refused payment."],
        [3.5, 3, "Orders cannot be cancelled", "The problem statement requires cancelling, but no route or function exists.", missing("src/app.py", "src/store.py"), "Add a cancel route that is allowed only while the order is waiting."],
        [2, 2, "Orders are lost on restart", "Orders are kept in a Python dictionary in memory.", found("src/store.py", 3, 3, "orders = {}"), "Save orders in a database such as SQLite."],
      ],
    },
    code_quality: { strengths: [{ reason: "Payment and storage are kept in separate files", evidence: found("src/app.py", 4, 5, "from src.pay import pay") }], losses: [[4.5, 4.5, "Bad input causes a server error", "Unknown menu items and missing fields raise KeyError instead of giving a clear message.", found("src/app.py", 20, 21, `MENU[item]["price"]`), "Check the request and return a 400 reply that explains the problem."]] },
    innovation: { strengths: [], losses: [[4, 4, "A familiar idea", "Ordering ahead with a queue position is common, and nothing extends it.", missing("README.md", "src/app.py"), "Use past orders to suggest quieter collection times."]] },
    testing: { strengths: [{ reason: "The main order route has a test", evidence: found("tests/test_orders.py", 4, 7, "def test_place_order():") }], losses: [[5, 5, "Only one test", "Queue position, payment failure and bad input are not tested.", missing("tests/test_orders.py"), "Add a test for each route and each failure."]] },
    documentation: { strengths: [{ reason: "Clear steps to run the project", evidence: found("README.md", 5, 8, "flask --app src/app run") }], losses: [[1.5, 1, "Limits are not mentioned", "The README does not say that payment is simulated.", missing("README.md"), "Add a short list of known limits."]] },
  },
  B: {
    problem_fit: { strengths: [queuePlace], losses: [[2.5, 3, "Staff have no screen", "Canteen staff cannot see or complete orders, so the queue never moves.", missing("src/app.py", "src/store.py"), "Add a staff page to mark orders as ready."]] },
    functionality: {
      strengths: [
        { reason: "The order flow is complete", evidence: found("src/app.py", 15, 25, "def submit_order():") },
        { reason: "Failed payments are handled", evidence: found("src/pay.py", 1, 5, "raise PaymentError", false) },
      ],
      losses: [[2.5, 3, "Orders cannot be cancelled", "There is no way to cancel after ordering.", missing("src/app.py"), "Add a cancel route and button."]],
    },
    code_quality: { strengths: [{ reason: "Short functions with clear names", evidence: found("src/store.py", 7, 16, "def save_order(student_id, items, total):") }], losses: [[4, 5, "No checks on input", "The request body is used without checking it.", found("src/app.py", 17, 18, `items = data["items"]`), "Check the request body before using it."]] },
    innovation: { strengths: [], losses: [[3.5, 3.5, "Few original features", "The project covers the basic flow only.", missing("README.md"), "Add one feature that makes this canteen different."]] },
    testing: { strengths: [], losses: [[5.5, 5, "Very low test coverage", "One test checks only the successful order.", found("tests/test_orders.py", 7, 7, "status_code == 201"), "Test failures as well as success."]] },
    documentation: { strengths: [{ reason: "Short and easy to follow", evidence: found("README.md", 10, 14, "## What works") }], losses: [[1.5, 1.5, "No description of the API", "The routes and their replies are not documented.", missing("README.md"), "List each route with an example."]] },
  },
};

function round(number: 1 | 2): Round {
  const judge = (name: Judge) => {
    const results = Object.fromEntries(
      criteria.map(({ id, max }): [string, CriterionResult] => {
        const { strengths, losses } = opinions[name][id]!;
        const deductions = losses.map(([first, second, reason, cause, evidence, howToImprove]) => ({ marksLost: number === 1 ? first : second, reason, cause, evidence, howToImprove }));
        return [id, { score: (toTenths(max) - toTenths(sumMarks(deductions.map((d) => d.marksLost)))) / 10, strengths, deductions }];
      }),
    );
    return { total: sumMarks(Object.values(results).map((r) => r.score)), criteria: results };
  };
  return { round: number, judges: { A: judge("A"), B: judge("B") } };
}

/** The preview has complete rounds and its own files. */
export const SAMPLE_REVIEW: ReviewData & { rounds: Round[]; files: Record<string, string[]> } = {
  submissionId: "SUB-0142",
  team: "Quiet Compilers",
  rubricVersion: 1,
  reasons: ["SCORE_GAP"],
  criteria,
  rounds: [round(1), round(2)],
  files: Object.fromEntries(Object.entries(files).map(([name, text]) => [name, text.split("\n")])),
};
