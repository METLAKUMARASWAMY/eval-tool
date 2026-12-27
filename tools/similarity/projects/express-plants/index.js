const express = require('express')
const cron = require('node-cron')
const nodemailer = require('nodemailer')
const Database = require('better-sqlite3')

const db = new Database('plants.db')
db.exec('CREATE TABLE IF NOT EXISTS plants (id INTEGER PRIMARY KEY, name TEXT, every INTEGER, last TEXT, owner TEXT)')
const mail = nodemailer.createTransport(process.env.SMTP_URL)
const router = express.Router()

const daysSince = (day) => Math.floor((Date.now() - Date.parse(day)) / 86400000)

function thirsty() {
  return db
    .prepare('SELECT * FROM plants')
    .all()
    .filter((plant) => daysSince(plant.last) >= plant.every)
}

router.get('/', (req, res) => {
  const plants = db.prepare('SELECT * FROM plants WHERE owner = ?').all(req.query.owner)
  res.render('plants', { plants, daysSince })
})

router.post('/', (req, res) => {
  const { name, every, owner } = req.body
  const today = new Date().toISOString().slice(0, 10)
  db.prepare('INSERT INTO plants (name, every, last, owner) VALUES (?, ?, ?, ?)').run(name, every, today, owner)
  res.redirect('/plants')
})

router.post('/:id/water', (req, res) => {
  const today = new Date().toISOString().slice(0, 10)
  const done = db.prepare('UPDATE plants SET last = ? WHERE id = ?').run(today, req.params.id)
  if (done.changes === 0) return res.status(404).render('missing')
  res.redirect('/plants')
})

cron.schedule('0 8 * * *', async () => {
  const byOwner = {}
  for (const plant of thirsty()) (byOwner[plant.owner] ??= []).push(plant.name)
  for (const [owner, names] of Object.entries(byOwner)) {
    await mail.sendMail({ to: owner, subject: 'Your plants are thirsty', text: names.join('\n') })
  }
})

const app = express()
app.set('view engine', 'ejs')
app.use(express.urlencoded({ extended: false }))
app.use('/plants', router)
app.listen(3000)
