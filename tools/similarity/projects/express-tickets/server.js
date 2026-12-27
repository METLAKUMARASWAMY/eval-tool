const express = require('express')
const { Pool } = require('pg')

const app = express()
const pool = new Pool({ connectionString: process.env.DATABASE_URL })
const LEVELS = ['low', 'normal', 'high', 'critical']

app.use(express.json())

app.get('/tickets', async (req, res) => {
  const { status = 'open', page = 1 } = req.query
  const { rows } = await pool.query(
    'SELECT * FROM tickets WHERE status = $1 ORDER BY level DESC, created LIMIT 20 OFFSET $2',
    [status, (page - 1) * 20],
  )
  res.json(rows)
})

app.post('/tickets', async (req, res) => {
  const { title, body, level = 'normal' } = req.body
  if (!title || !LEVELS.includes(level)) {
    return res.status(400).json({ error: 'A title and a known level are needed' })
  }
  const { rows } = await pool.query(
    'INSERT INTO tickets (title, body, level) VALUES ($1, $2, $3) RETURNING id',
    [title, body, LEVELS.indexOf(level)],
  )
  res.status(201).json(rows[0])
})

app.patch('/tickets/:id/assign', async (req, res) => {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const agents = await client.query(
      'SELECT a.id, COUNT(t.id) AS load FROM agents a LEFT JOIN tickets t ON t.agent = a.id GROUP BY a.id',
    )
    const quietest = agents.rows.reduce((x, y) => (Number(x.load) <= Number(y.load) ? x : y))
    await client.query('UPDATE tickets SET agent = $1 WHERE id = $2', [quietest.id, req.params.id])
    await client.query('COMMIT')
    res.json({ agent: quietest.id })
  } catch (error) {
    await client.query('ROLLBACK')
    res.status(500).json({ error: 'Nobody could be assigned' })
  } finally {
    client.release()
  }
})

app.listen(process.env.PORT || 3000, () => console.log('help desk is running'))
