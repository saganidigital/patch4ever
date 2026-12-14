import { Link } from 'react-router-dom'
import { CONTACT } from '../data/siteData'

export default function PolicyPage({ mode = 'privacy' }) {
  const isPrivacy = mode === 'privacy'

  return (
    <main id="content" className="mx-auto max-w-4xl px-4 py-12 sm:px-6 sm:py-16">
      <div className="stitched-card rounded-3xl bg-white p-7 shadow-md sm:p-10 dark:bg-neutral-800">
        <p className="font-heading text-xs font-bold tracking-widest text-accent-600 uppercase dark:text-accent-400">
          LEGAL &amp; PRIVACY
        </p>
        <h1 className="mt-2 font-heading text-3xl font-black text-primary-800 uppercase sm:text-4xl dark:text-white">
          {isPrivacy ? 'Privacy Policy' : 'Terms & Conditions'}
        </h1>
        <p className="mt-2 text-xs font-semibold text-neutral-500 dark:text-neutral-400">
          Last updated: December 2026 · {CONTACT.email}
        </p>

        {isPrivacy ? (
          <div className="mt-8 space-y-6 text-sm leading-relaxed text-neutral-700 sm:text-base dark:text-neutral-200">
            <section>
              <h2 className="font-heading text-xl font-bold text-primary-700 dark:text-primary-300">
                1. Information We Collect
              </h2>
              <p className="mt-2">
                When you request a free proof, submit an order, contact our team, or subscribe to updates, we collect only the information needed to fulfill your request: your name, email address, phone number, company name, shipping address, patch specifications, and uploaded artwork files.
              </p>
            </section>

            <section>
              <h2 className="font-heading text-xl font-bold text-primary-700 dark:text-primary-300">
                2. How We Use &amp; Protect Your Data
              </h2>
              <p className="mt-2">
                Your details are used solely to prepare digital proofs, manufacture and ship custom patch orders, and respond to support inquiries. Order and subscriber records are stored in access-controlled server-side databases protected by Row Level Security and are never sold to third parties.
              </p>
            </section>

            <section>
              <h2 className="font-heading text-xl font-bold text-primary-700 dark:text-primary-300">
                3. Browser Storage &amp; Third-Party Services
              </h2>
              <p className="mt-2">
                We use browser local storage only for your theme preference and shopping cart items—not for tracking profiles. Production deployments may use Cloudflare Turnstile for bot protection and Supabase for encrypted order storage.
              </p>
            </section>

            <section>
              <h2 className="font-heading text-xl font-bold text-primary-700 dark:text-primary-300">
                4. Your Access &amp; Deletion Rights
              </h2>
              <p className="mt-2">
                You may request access to, correction of, or deletion of your order, contact, or newsletter records at any time by emailing{' '}
                <a href={`mailto:${CONTACT.email}`} className="font-semibold text-primary-700 underline dark:text-primary-300">
                  {CONTACT.email}
                </a>
                .
              </p>
            </section>
          </div>
        ) : (
          <div className="mt-8 space-y-6 text-sm leading-relaxed text-neutral-700 sm:text-base dark:text-neutral-200">
            <section>
              <h2 className="font-heading text-xl font-bold text-primary-700 dark:text-primary-300">
                1. Artwork &amp; Intellectual Property
              </h2>
              <p className="mt-2">
                By submitting artwork or logos to Patch4Ever, you confirm that you own or have permission to reproduce those designs. We reserve the right to decline orders that infringe third-party trademarks or copyrights.
              </p>
            </section>

            <section>
              <h2 className="font-heading text-xl font-bold text-primary-700 dark:text-primary-300">
                2. Digital Proofs &amp; Production Approval
              </h2>
              <p className="mt-2">
                Every custom order includes a complimentary digital proof. Production begins only after you approve your proof. Once approved, custom-manufactured orders cannot be cancelled mid-production.
              </p>
            </section>

            <section>
              <h2 className="font-heading text-xl font-bold text-primary-700 dark:text-primary-300">
                3. Pricing, Shipping &amp; Quality Guarantee
              </h2>
              <p className="mt-2">
                Final order pricing is calculated server-side from our published size, coverage, and quantity tiers. Ground shipping is free within the continental United States. Any patches arriving with a manufacturing defect are replaced free of charge.
              </p>
            </section>
          </div>
        )}

        <div className="mt-10 flex flex-wrap gap-4 border-t border-dashed border-primary-200 pt-6 text-sm font-bold dark:border-primary-800">
          <Link to="/" className="text-primary-700 underline underline-offset-4 dark:text-primary-300">
            ← Back to Home
          </Link>
          <Link
            to={isPrivacy ? '/policies/terms-and-conditions' : '/policies/privacy-policy'}
            className="text-accent-600 underline underline-offset-4 dark:text-accent-400"
          >
            {isPrivacy ? 'Read Terms & Conditions' : 'Read Privacy Policy'}
          </Link>
        </div>
      </div>
    </main>
  )
}
