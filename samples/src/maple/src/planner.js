const DAY = 24 * 60 * 60 * 1000;

function daysUntil(date, today) {
  return Math.ceil((Date.parse(date) - today.getTime()) / DAY);
}

function topicsByUrgency(exams, today) {
  return exams
    .filter((exam) => daysUntil(exam.date, today) > 0)
    .flatMap((exam) =>
      exam.topics.map((topic) => ({
        subject: exam.subject,
        title: topic.title,
        minutes: topic.difficulty * 25,
        urgency: topic.difficulty / daysUntil(exam.date, today),
      })),
    )
    .sort((first, second) => second.urgency - first.urgency);
}

function buildPlan(exams, today, hoursPerDay) {
  const queue = topicsByUrgency(exams, today);
  const plan = [];
  for (let offset = 0; queue.length && offset < 60; offset += 1) {
    let left = hoursPerDay * 60;
    const sessions = [];
    while (queue.length && left >= 25) {
      const topic = queue[0];
      const minutes = Math.min(50, left, topic.minutes);
      sessions.push({ subject: topic.subject, title: topic.title, minutes });
      topic.minutes -= minutes;
      left -= minutes + 5;
      if (topic.minutes <= 0) queue.shift();
      else queue.push(queue.shift());
    }
    plan.push({ day: new Date(today.getTime() + offset * DAY).toISOString().slice(0, 10), sessions });
  }
  return plan;
}

module.exports = { buildPlan, daysUntil };
