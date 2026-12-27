import express from 'express'
import mongoose from 'mongoose'

const app = express()
app.use(express.json())

const rideSchema = new mongoose.Schema({
  driver: { type: String, required: true },
  from: { type: String, required: true },
  to: { type: String, required: true },
  leaves: { type: Date, required: true },
  seats: { type: Number, min: 1, max: 8 },
  riders: [String],
})
rideSchema.virtual('left').get(function () {
  return this.seats - this.riders.length
})
const Ride = mongoose.model('Ride', rideSchema)

const minutesApart = (a, b) => Math.abs(a - b) / 60000

app.get('/rides/match', async (req, res, next) => {
  try {
    const wanted = new Date(req.query.time)
    const rides = await Ride.find({ from: req.query.from, to: req.query.to })
    const matches = rides
      .filter((ride) => ride.left > 0 && minutesApart(ride.leaves, wanted) < 45)
      .sort((a, b) => minutesApart(a.leaves, wanted) - minutesApart(b.leaves, wanted))
    res.json(matches)
  } catch (err) {
    next(err)
  }
})

app.post('/rides', async (req, res, next) => {
  try {
    const ride = await Ride.create(req.body)
    res.status(201).json(ride)
  } catch (err) {
    next(err)
  }
})

app.post('/rides/:id/join', async (req, res, next) => {
  try {
    const ride = await Ride.findById(req.params.id)
    if (!ride) return res.sendStatus(404)
    if (ride.left < 1 || ride.riders.includes(req.body.name)) {
      return res.status(409).json({ message: 'You cannot join this ride' })
    }
    ride.riders.push(req.body.name)
    await ride.save()
    res.json({ left: ride.left })
  } catch (err) {
    next(err)
  }
})

app.use((err, req, res, next) => {
  const status = err.name === 'ValidationError' ? 400 : 500
  res.status(status).json({ message: err.message })
})

await mongoose.connect(process.env.MONGO_URL)
app.listen(4000)
