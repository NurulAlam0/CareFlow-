import Link from 'next/link';

export const metadata = { title: 'Privacy Policy — CareFlow' };

export default function PrivacyPage() {
  return (
    <main style={{ maxWidth: 760, margin: '0 auto', padding: '48px 24px', lineHeight: 1.7 }}>
      <p><Link href="/">← Back to home</Link></p>
      <h1>Privacy Policy</h1>
      <p>CareFlow is operated for <strong>Global Hospital</strong>, Pahartoli, Chittagong. This policy explains what information the system holds and how it is used.</p>
      <h2>Information we collect</h2>
      <p>When you register as a patient we store your name, email address or phone number, and the profile details you choose to add. When you book an appointment we store the doctor, department, date, time slot and the reason you provide. Prescriptions, bills and payment records created during your care are stored against your patient account.</p>
      <h2>How we use it</h2>
      <p>Your information is used only to manage appointments, consultations, prescriptions, billing and related hospital operations. Staff access is limited by role: doctors see their own patients, receptionists manage bookings and bills, and administrators manage the system.</p>
      <h2>AI assistant</h2>
      <p>Your messages and private health records stay inside CareFlow. Raw messages, symptoms, medical history, prescriptions and personal details are never sent to an external AI provider. When the AI assistant is enabled it receives only fixed instructions and limited public directory or availability facts.</p>
      <h2>Payments</h2>
      <p>Online payments are processed by the payment gateway. CareFlow stores the payment status and transaction reference, not your card details.</p>
      <h2>Contact</h2>
      <p>For privacy questions, contact Global Hospital, Pahartoli, Chittagong — email <a href="mailto:globalhospital@gmail.com">globalhospital@gmail.com</a>, phone <a href="tel:+8801869852365">01869852365</a>.</p>
    </main>
  );
}
