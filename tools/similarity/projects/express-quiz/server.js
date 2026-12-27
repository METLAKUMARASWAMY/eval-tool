const http = require('http')
const express = require('express')
const { Server } = require('socket.io')

const app = express()
const server = http.createServer(app)
const io = new Server(server)
const rooms = new Map()

app.use(express.static('client'))

function makeCode() {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ'
  return Array.from({ length: 4 }, () => letters[Math.floor(Math.random() * letters.length)]).join('')
}

function points(answeredAt, startedAt, seconds) {
  const used = (answeredAt - startedAt) / 1000
  return Math.max(0, Math.round(1000 * (1 - used / seconds / 2)))
}

function showQuestion(code) {
  const room = rooms.get(code)
  const question = room.questions[room.current]
  if (!question) {
    const board = [...room.players.values()].sort((a, b) => b.score - a.score)
    io.to(code).emit('finished', board.slice(0, 5))
    rooms.delete(code)
    return
  }
  room.startedAt = Date.now()
  room.answers = new Set()
  io.to(code).emit('question', { text: question.text, options: question.options, seconds: 20 })
  room.timer = setTimeout(() => finishQuestion(code), 20000)
}

function finishQuestion(code) {
  const room = rooms.get(code)
  clearTimeout(room.timer)
  io.to(code).emit('solution', room.questions[room.current].correct)
  room.current += 1
  setTimeout(() => showQuestion(code), 4000)
}

io.on('connection', (socket) => {
  socket.on('host', (questions, reply) => {
    const code = makeCode()
    rooms.set(code, { questions, current: 0, players: new Map() })
    socket.join(code)
    reply(code)
  })
  socket.on('join', (code, name, reply) => {
    const room = rooms.get(code)
    if (!room) return reply({ error: 'There is no such room' })
    room.players.set(socket.id, { name, score: 0 })
    socket.join(code)
    reply({ ok: true })
  })
  socket.on('begin', showQuestion)
  socket.on('answer', (code, choice) => {
    const room = rooms.get(code)
    if (!room || room.answers.has(socket.id)) return
    room.answers.add(socket.id)
    if (choice === room.questions[room.current].correct) {
      room.players.get(socket.id).score += points(Date.now(), room.startedAt, 20)
    }
    if (room.answers.size === room.players.size) finishQuestion(code)
  })
})

server.listen(3000)
