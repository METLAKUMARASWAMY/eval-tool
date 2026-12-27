const express = require("express");
const path = require("path");
const { buildPlan } = require("./planner");
const { nextReview } = require("./reviews");

const server = express();
const students = new Map();

server.use(express.json());
server.use(express.static(path.join(__dirname, "../public")));

server.put("/students/:name/exams", (req, res) => {
  const exams = Array.isArray(req.body) ? req.body : [];
  const invalid = exams.find((exam) => !exam.subject || Number.isNaN(Date.parse(exam.date)));
  if (invalid) {
    res.status(400).json({ message: `Check the subject and date of ${invalid.subject || "one exam"}` });
    return;
  }
  students.set(req.params.name, { exams, reviews: [] });
  res.json({ saved: exams.length });
});

server.get("/students/:name/plan", (req, res) => {
  const student = students.get(req.params.name);
  if (!student) return res.sendStatus(404);
  const hours = Math.min(8, Math.max(1, Number(req.query.hours) || 2));
  return res.json(buildPlan(student.exams, new Date(), hours));
});

server.post("/students/:name/reviews", (req, res) => {
  const student = students.get(req.params.name);
  if (!student) return res.sendStatus(404);
  const review = nextReview(req.body.topic, req.body.quality, student.reviews);
  student.reviews.push(review);
  return res.status(201).json(review);
});

server.listen(process.env.PORT || 3000, () => console.log("Study planner is ready"));
