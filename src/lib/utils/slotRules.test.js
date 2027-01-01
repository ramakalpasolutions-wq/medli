import test from 'node:test'
import assert from 'node:assert/strict'
import {
  bookingTimeError, cleanCollectionAddress, doctorSlots, findDoctorSlot, homeAreaError, istDate, labTimeError, labTimes,
} from './slotRules.js'

// 4 January 2027 is a Monday.
const doctor = {
  availability: [
    { dayOfWeek: 1, startTime: '09:00', endTime: '10:00', slotDuration: 15 },
    { dayOfWeek: 1, startTime: '17:00', endTime: '18:00', slotDuration: 30 },
  ],
  exceptions: [
    { date: '2027-01-11T00:00:00.000Z', available: false, reason: 'Wedding' },
    { date: '2027-01-18T00:00:00.000Z', available: false, startTime: '09:20', endTime: '09:40' },
  ],
}
const at = (date, time) => new Date(`${date}T${time}:00+05:30`)

test('doctor slots follow the weekly hours', () => {
  assert.deepEqual(doctorSlots(doctor, '2027-01-04').slots.map((s) => s.startTime), ['09:00', '09:15', '09:30', '09:45', '17:00', '17:30'])
  assert.equal(doctorSlots(doctor, '2027-01-05').slots.length, 0)
})

test('leave removes the whole day or only its hours', () => {
  assert.equal(doctorSlots(doctor, '2027-01-11').leave, 'Wedding')
  assert.deepEqual(doctorSlots(doctor, '2027-01-18').slots.map((s) => s.startTime), ['09:00', '09:45', '17:00', '17:30'])
})

test('only real slots can be booked, and the server sets the end time', () => {
  assert.equal(findDoctorSlot(doctor, at('2027-01-04', '17:00')).endTime.toISOString(), at('2027-01-04', '17:30').toISOString())
  for (const [date, time] of [['2027-01-04', '03:00'], ['2027-01-04', '09:07'], ['2027-01-04', '10:00'], ['2027-01-11', '09:00'], ['2027-01-18', '09:15']]) {
    assert.ok(findDoctorSlot(doctor, at(date, time)).error, `${date} ${time}`)
  }
})

test('booking time must be in the future and not too far', () => {
  const now = at('2027-01-04', '12:00')
  assert.ok(bookingTimeError(at('2027-01-04', '11:59'), now))
  assert.ok(bookingTimeError(at('2032-01-04', '12:00'), now))
  assert.ok(bookingTimeError('nonsense', now))
  assert.equal(bookingTimeError(at('2027-01-05', '09:00'), now), null)
})

test('the day changes at midnight in India', () => {
  assert.equal(istDate('2027-01-03T18:29:00Z'), '2027-01-03')
  assert.equal(istDate('2027-01-03T18:30:00Z'), '2027-01-04')
})

const lab = {
  walkInSlots: [{ dayOfWeek: 1, startTime: '07:00', endTime: '20:00' }],
  homeCollection: { slots: [{ dayOfWeek: 1, startTime: '06:00', endTime: '09:00' }], areaCoverage: ['Brodipet', 'Lakshmi Puram'] },
}

test('lab times follow its hours', () => {
  assert.equal(labTimeError(lab, 'walk_in', at('2027-01-04', '19:30')), null)
  assert.ok(labTimeError(lab, 'walk_in', at('2027-01-04', '02:00')))
  assert.ok(labTimeError(lab, 'walk_in', at('2027-01-05', '10:00')))
  assert.ok(labTimeError(lab, 'home', at('2027-01-04', '09:00')))
  assert.equal(labTimeError({}, 'walk_in', at('2027-01-05', '10:00')), null)
  assert.deepEqual(labTimes(lab, 'home', '2027-01-04', at('2027-01-04', '08:00')), ['08:30'])
})

test('home collection only where the lab goes', () => {
  assert.equal(homeAreaError(lab, { line1: '12, 4th lane, BRODIPET', city: 'Guntur' }), null)
  assert.equal(homeAreaError(lab, { line1: '5 lakshmi  puram', city: 'Guntur' }), null)
  assert.ok(homeAreaError(lab, { line1: 'Karol Bagh', city: 'Delhi' }))
  assert.equal(homeAreaError({}, { line1: 'anywhere', city: 'x' }), null)
})

test('addresses are checked and cleaned', () => {
  assert.ok(cleanCollectionAddress({}).error)
  assert.ok(cleanCollectionAddress({ line1: 'a', city: 'b', pincode: '12' }).error)
  assert.deepEqual(cleanCollectionAddress({ line1: ' a ', city: 'b', pincode: '522002', junk: 1 }).address, { line1: 'a', city: 'b', state: null, pinCode: '522002' })
})
