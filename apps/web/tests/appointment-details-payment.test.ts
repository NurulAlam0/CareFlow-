import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canPatientInitiateAppointmentPayment } from '../src/components/appointment-details-workspace';

const payableAppointment = {
  status: 'BOOKED',
  isActiveBooking: true,
  consultationFeeMinor: 2500,
};

test('patient payment is available only for active payable appointments', () => {
  assert.equal(canPatientInitiateAppointmentPayment('patient', payableAppointment, false, null), true);
  assert.equal(canPatientInitiateAppointmentPayment('patient', { ...payableAppointment, status: 'CANCELLED' }, false, null), false);
  assert.equal(canPatientInitiateAppointmentPayment('patient', { ...payableAppointment, isActiveBooking: false }, false, null), false);
  assert.equal(canPatientInitiateAppointmentPayment('patient', { ...payableAppointment, consultationFeeMinor: 0 }, false, null), false);
  assert.equal(canPatientInitiateAppointmentPayment('patient', { ...payableAppointment, consultationFeeMinor: null }, false, null), false);
  assert.equal(canPatientInitiateAppointmentPayment('patient', payableAppointment, false, 'review_required'), false);
  assert.equal(canPatientInitiateAppointmentPayment('patient', payableAppointment, true, 'paid'), false);
  assert.equal(canPatientInitiateAppointmentPayment('doctor', payableAppointment, false, null), false);
});
