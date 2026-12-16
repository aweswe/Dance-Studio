'use client';

import { useState } from 'react';
import { ArrowUpRight, CheckCircle2, Loader2, MessageCircle } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { submitTrainerApplication } from '@/actions/enquiries';

export function TeachWithUsForm() {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [styles, setStyles] = useState('');
  const [experience, setExperience] = useState('');
  const [portfolio, setPortfolio] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [submitted, setSubmitted] = useState<{ whatsappDirectUrl?: string } | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    const res = await submitTrainerApplication({
      name,
      phone,
      email,
      styles,
      experience,
      portfolio,
      message,
    });
    setLoading(false);
    if (!res.success) {
      setError(res.error || 'Could not submit application. Please check all fields.');
      return;
    }
    setSubmitted({ whatsappDirectUrl: res.whatsappDirectUrl });
    setName('');
    setPhone('');
    setEmail('');
    setStyles('');
    setExperience('');
    setPortfolio('');
    setMessage('');
  };

  if (submitted) {
    return (
      <div className="rounded-md border border-line bg-surface p-8 text-center space-y-4">
        <div className="w-12 h-12 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center mx-auto">
          <CheckCircle2 size={24} />
        </div>
        <h3 className="font-anton text-2xl uppercase tracking-tight text-ink">
          Application Received
        </h3>
        <p className="text-sm text-ink-2 max-w-md mx-auto leading-relaxed">
          Thank you for applying to teach at Rhythmzz Academy of Dance! Your profile and demo video link have been saved for our artistic director&apos;s review, and we&apos;ll reach out via WhatsApp shortly.
        </p>
        <div className="flex flex-wrap justify-center gap-3 pt-2">
          {submitted.whatsappDirectUrl && (
            <a
              href={submitted.whatsappDirectUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 rounded-md bg-emerald-600 text-white px-4 py-2 text-xs font-bold hover:bg-emerald-700"
            >
              <MessageCircle size={14} /> Also Follow Up on WhatsApp
            </a>
          )}
          <button
            type="button"
            onClick={() => setSubmitted(null)}
            className="text-xs font-bold text-bl hover:underline px-3 py-2 cursor-pointer"
          >
            Submit Another Application
          </button>
        </div>
      </div>
    );
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="rounded-md border border-line bg-surface p-6 sm:p-8 space-y-4 shadow-sm"
    >
      <div className="space-y-1">
        <label className="text-[11px] font-bold uppercase tracking-wider text-ink block">
          Full Name *
        </label>
        <Input
          type="text"
          required
          placeholder="e.g. Rahul Sharma"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="space-y-1">
          <label className="text-[11px] font-bold uppercase tracking-wider text-ink block">
            WhatsApp Mobile *
          </label>
          <Input
            type="tel"
            required
            placeholder="e.g. 90529 80859"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
          />
        </div>

        <div className="space-y-1">
          <label className="text-[11px] font-bold uppercase tracking-wider text-ink block">
            Email Address
          </label>
          <Input
            type="email"
            placeholder="e.g. rahul@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="space-y-1">
          <label className="text-[11px] font-bold uppercase tracking-wider text-ink block">
            Dance Styles *
          </label>
          <Input
            type="text"
            required
            placeholder="e.g. Hip Hop, Contemporary, Kuchipudi"
            value={styles}
            onChange={(e) => setStyles(e.target.value)}
          />
        </div>

        <div className="space-y-1">
          <label className="text-[11px] font-bold uppercase tracking-wider text-ink block">
            Years of Experience
          </label>
          <Input
            type="text"
            placeholder="e.g. 5+ years"
            value={experience}
            onChange={(e) => setExperience(e.target.value)}
          />
        </div>
      </div>

      <div className="space-y-1">
        <label className="text-[11px] font-bold uppercase tracking-wider text-ink block">
          Demo / Audition Video or Instagram Link *
        </label>
        <Input
          type="text"
          required
          placeholder="https://instagram.com/yourhandle or YouTube video link"
          value={portfolio}
          onChange={(e) => setPortfolio(e.target.value)}
        />
      </div>

      <div className="space-y-1">
        <label className="text-[11px] font-bold uppercase tracking-wider text-ink block">
          Tell us about yourself
        </label>
        <textarea
          rows={3}
          placeholder="Brief summary of your training, teaching style, and availability..."
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          className="w-full rounded-md border border-line bg-canvas px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-3 focus:outline-none focus:ring-2 focus:ring-bl focus:border-bl/50"
        />
      </div>

      {error && (
        <p className="text-xs font-medium text-danger bg-danger/10 border border-danger/30 rounded-md px-3 py-2">
          {error}
        </p>
      )}

      <div className="pt-2">
        <Button type="submit" variant="primary" className="w-full" disabled={loading}>
          {loading ? (
            <>
              <Loader2 size={14} className="animate-spin mr-1.5" /> Submitting Application…
            </>
          ) : (
            <>
              Submit Faculty Application
              <ArrowUpRight size={14} className="ml-1" />
            </>
          )}
        </Button>
      </div>
    </form>
  );
}
