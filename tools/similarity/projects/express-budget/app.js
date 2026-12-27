const express = require('express')
const fs = require('fs/promises')
const path = require('path')

const FILE = path.join(__dirname, 'data.json')
const app = express()
app.use(express.json())
app.use(express.static('public'))

async function read() {
  try {
    return JSON.parse(await fs.readFile(FILE, 'utf8'))
  } catch {
    return { limits: {}, expenses: [] }
  }
}

function summary(data, month) {
  const totals = {}
  for (const item of data.expenses) {
    if (!item.date.startsWith(month)) continue
    totals[item.category] = (totals[item.category] || 0) + item.amount
  }
  return Object.entries(totals).map(([category, spent]) => {
    const limit = data.limits[category]
    return { category, spent, limit, over: limit !== undefined && spent > limit }
  })
}

app.get('/api/summary/:month', async (req, res) => {
  const data = await read()
  res.json(summary(data, req.params.month))
})

app.post('/api/expenses', async (req, res) => {
  const amount = Number(req.body.amount)
  if (!Number.isFinite(amount) || amount <= 0) {
    res.status(422).send('The amount must be a positive number')
    return
  }
  const data = await read()
  data.expenses.push({
    amount,
    category: req.body.category || 'other',
    date: new Date().toISOString().slice(0, 10),
  })
  await fs.writeFile(FILE, JSON.stringify(data))
  const warning = summary(data, new Date().toISOString().slice(0, 7)).filter((row) => row.over)
  res.status(201).json({ warning })
})

app.put('/api/limits/:category', async (req, res) => {
  const data = await read()
  data.limits[req.params.category] = Number(req.body.limit)
  await fs.writeFile(FILE, JSON.stringify(data))
  res.sendStatus(204)
})

app.listen(8080)
