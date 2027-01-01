import Link from 'next/link';

export const metadata = { title: 'Terms of Service — CareFlow' };

export default function TermsPage() {
  return (
    <main style={{ maxWidth: 760, margin: '0 auto', padding: '48px 24px', lineHeight: 1.7 }}>
      <p><Link href="/">← Back to home</Link></p>
      <h1>Terms of Service</h1>
      <p>CareFlow is the appointment system of <strong>Global Hospital</strong>, Pahartoli, Chittagong. By using it you agree to these terms.</p>
      <h2>Appointments</h2>
      <p>Booking an appointment reserves the selected doctor and time slot. An appointment is confirmed after the consultation fee payment is verified, where online payment applies. Please arrive before your scheduled time and check in at reception.</p>
      <h2>Cancellation and changes</h2>
      <p>To cancel or change an appointment, contact the hospital reception. The hospital may reschedule appointments when a doctor is unavailable; affected patients will be informed through their account.</p>
      <h2>Your account</h2>
      <p>Keep your login details private. You are responsible for activity under your account. Provide accurate contact information so the hospital can reach you about your appointments.</p>
      <h2>Medical advice</h2>
      <p>CareFlow manages scheduling and records. It does not provide medical diagnosis or treatment advice; medical questions should be discussed with your doctor. In an emergency, contact the hospital directly or go to the nearest emergency department.</p>
      <h2>Contact</h2>
      <p>Global Hospital, Pahartoli, Chittagong — email <a href="mailto:globalhospital@gmail.com">globalhospital@gmail.com</a>, phone <a href="tel:+8801869852365">01869852365</a>.</p>
    </main>
  );
}
