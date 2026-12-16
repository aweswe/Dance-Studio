export const TERMS_VERSION = '2026-12';

export interface TermsClause {
  title: string;
  items: string[];
}

export const STUDENT_TERMS_SECTIONS: TermsClause[] = [
  {
    title: '1. Platform Terms of Use & Portal Account',
    items: [
      'By accessing or creating an account on the Rhythmzz Academy of Dance portal, you agree to provide accurate, complete registration details (name, phone number, email, and guardian information for minors below 18).',
      'Your portal login is strictly personal. You are responsible for safeguarding your password and verification OTPs and for all activity performed under your account.',
      'Rhythmzz Academy of Dance (Sainikpuri / Neredmet X Road, Secunderabad) reserves the right to update schedules, faculty assignments, or policies with notice on the portal.',
    ],
  },
  {
    title: '2. Fee Due Dates, Non-Waivable Late Fees & Receipts',
    items: [
      'Monthly fees are payable in full on or before the 7th day of each calendar month. Quarterly, half-yearly, and annual plans are payable in advance prior to the cycle start date.',
      'Any late fee triggered after the 7th of the month is automatic, mandatory, and strictly non-waivable under any circumstances.',
      'Official digital receipts are generated automatically on payment confirmation and remain permanently downloadable in your Student Portal under Fees.',
      'Custom or partial fee payments recorded through official academy payment links or the studio desk reduce your outstanding balance; full monthly coverage requires clearing any remaining balance.',
    ],
  },
  {
    title: '3. Attendance Tracking & 7-Day Dispute Window',
    items: [
      'Instructors record attendance on the day of each class. Students and parents can view real-time records in the Student Portal.',
      'Any discrepancy in marked attendance must be reported in writing via WhatsApp or the studio desk within 7 calendar days of the session. Requests raised after 7 days cannot be altered.',
      'Missed classes without approved prior leave notice do not qualify for fee carry-forward or fee deduction.',
    ],
  },
  {
    title: '4. Refunds, Batch Changes & Minimum Enrolment',
    items: [
      'Fees once paid for classes, workshops, merchandise, or studio rentals are non-refundable and non-transferable except in cases of studio-initiated cancellation.',
      'Batch switches are subject to open capacity and studio approval via the Batch Switch request flow in your Student Portal.',
    ],
  },
  {
    title: '5. Studio Conduct, Safety & Media Consent',
    items: [
      'Students must wear comfortable, safe practice attire and indoor footwear/barefoot as required for their dance style.',
      'Practice and showcase photos or reels recorded at the academy may be featured on Rhythmzz Academy official channels unless an explicit written opt-out is submitted to administration.',
      'Participants assume responsibility for physical readiness during dance/fitness sessions and must inform instructors of any prior injuries.',
    ],
  },
  {
    title: '6. Governing Law & Jurisdiction',
    items: [
      'All disputes arising out of portal usage, class enrolment, or payments are governed by the laws of India with exclusive jurisdiction vested in the courts at Hyderabad / Secunderabad, Telangana.',
    ],
  },
];

export const INSTRUCTOR_TERMS_SECTIONS: TermsClause[] = [
  {
    title: 'Part A — Onboarding, Official Gear & Daily Portal Obligations',
    items: [
      'All instructors must complete their academy profile, wear official Rhythmzz Academy branded gear during every class/event/showcase under the Rhythmzz banner, and submit valid Aadhaar & PAN verification before payouts.',
      'Social Media Standard: Trainers must share at least 2 posts or 1 reel weekly highlighting training at Rhythmzz and tag @rhythmzzdance.live, maintaining respectful brand conduct.',
      'Daily Portal Logging: Student attendance must be marked accurately on the same day as each class, alongside daily teaching notes in My Log. Punctuality of at least 10 minutes prior to session start is mandatory.',
      'Strict Confidentiality & Minor Safety: Student phone numbers and personal data visible in the portal are strictly confidential and may never be copied, exported, or used to solicit classes outside Rhythmzz.',
    ],
  },
  {
    title: 'Part B — Revenue Share Tiers & Payout Cycle',
    items: [
      'Trainer compensation follows monthly verified performance tiers: Starter (35% split), Growth (38%), Senior (40%), and Elite (45%).',
      'Verified payouts are settled on the 10th of the following calendar month after attendance and log verification, subject to statutory tax deductions.',
    ],
  },
  {
    title: 'Part C — Cancellations, Leave Notice & Non-Solicitation',
    items: [
      'Emergency class cancellations with less than 6 hours advance notice without an approved substitute incur a ₹200 administrative deduction unless waived by studio management for documented emergencies.',
      'Schedule updates require at least 24 hours advance coordination through the Portal.',
      'Non-Solicitation: For 12 months following separation from Rhythmzz Academy, trainers shall not directly solicit studio students or divert academy batches to external competing venues within the local service radius.',
    ],
  },
  {
    title: 'Part D — Engagement Status & Governing Law',
    items: [
      'Instructors operate as independent faculty contractors unless a separate salaried employment contract specifies otherwise. Disputes are subject to exclusive jurisdiction in Hyderabad, Telangana.',
    ],
  },
];
