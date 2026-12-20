import { useState } from 'react';

const videoUrl = 'https://youtu.be/yqjFzFpeskM';
const sourceUrl = 'https://github.com/Phoenix-rush/shaadios';

export function accountMode(hash: string) {
  if (hash === '#signup') return 'signup';
  if (hash === '#signin') return 'login';
  return null;
}

function Logo() {
  return (
    <a className="lp-logo" href="#top" aria-label="ShaadiOS home">
      <img src="/petal.svg" width="42" height="42" alt="" />
      <span>Shaadi<span>OS</span></span>
    </a>
  );
}

function Arrow() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 12h17m-7-7 7 7-7 7" />
    </svg>
  );
}

const steps = [
  {
    title: 'Bring your guest list',
    copy: 'Import a CSV or add names by hand. Group families and flag guests who need separate tables.',
    art: <><circle cx="18" cy="13" r="6"/><path d="M6 34v-2a12 10 0 0 1 24 0v2H6Zm22-26a6 6 0 0 1 0 11m4 4c5 1 7 5 7 10h-4"/></>,
  },
  {
    title: 'Plan for comfort',
    copy: 'Mark heated tables, reserve wheelchair spaces and tell us who needs warmth or simply prefers it.',
    art: <><path d="M22 4c2 10 11 12 12 21 1 8-5 14-13 14S7 34 8 25c0-4 2-7 5-11 0 5 1 7 3 8 5-4 7-11 6-18Z"/><path d="M19 38c-6-6 2-10 4-15 4 5 7 11 1 15"/></>,
  },
  {
    title: 'Adjust as plans change',
    copy: 'Add late RSVPs or switch off a heater. See exactly who needs to move and who can stay put.',
    art: <><path d="M36 18A15 15 0 0 0 10 11l-4 5m0-10v10h10M6 26a15 15 0 0 0 26 7l4-5m0 10V28H26"/><path d="m15 22 4 4 8-9"/></>,
  },
];

// These three frames are successive published revisions of the same sample wedding.
// Visitors can inspect them without signing in, submitting a job or fetching private data.
const examples = [
  {
    id: 'original',
    label: 'Original plan',
    title: '400 guests, 50 tables.',
    description: 'The planner marked 20 tables as heated. Everyone with a hard requirement got a suitable table, and 149 of 150 warmth preferences were met.',
    alt: 'Initial seating plan with two rows of heated tables and three rows of regular tables.',
    result: '400 guests seated',
  },
  {
    id: 'arrivals',
    label: '+24 RSVPs',
    title: '24 more guests. Only 9 moved.',
    description: '391 of the original 400 guests kept their tables. Guest 190 moved from T05 to T25. The planner can see exactly which place cards to update.',
    alt: 'Revised plan for 424 guests. Purple marks table changes and green plus signs mark new arrivals. T25 is selected.',
    result: '97.75% kept their tables',
  },
  {
    id: 'heating',
    label: 'Heater off',
    title: 'One heater down. Nobody moved.',
    description: 'When the heater at T04 stopped working, all 424 guests could stay seated. Warmth preferences met fell from 158 to 150 out of 159. All required seats were still covered.',
    alt: 'T04 has a red OFF marker. All 424 guests kept the tables they had after the late arrivals.',
    result: '100% kept their tables',
  },
];

function Preview() {
  const [index, choose] = useState(1);
  const example = examples[index];
  return (
    <section className="lp-preview lp-wrap" id="preview" aria-labelledby="preview-title">
      <div className="lp-preview-head">
        <div>
          <div className="lp-kicker">Recorded example</div>
          <h2 id="preview-title">One wedding, three plans.</h2>
        </div>
        <div className="lp-switch" role="group" aria-label="Choose a seating plan">
          {examples.map((p, i) => (
            <button key={p.id} type="button" aria-pressed={index === i} onClick={() => choose(i)}>
              {p.label}
            </button>
          ))}
        </div>
      </div>
      <div className="lp-example">
        <figure>
          <div className="lp-stage">Wedding stage</div>
          <img src={'/images/' + example.id + '.webp'} alt={example.alt} width="1056" height="506" loading="lazy" />
          <figcaption><span>Heated</span><span>Regular</span><span>Moved</span><span>New RSVP</span><span>Heater off</span></figcaption>
        </figure>
        <div aria-live="polite" aria-atomic="true" className="lp-observation">
          <span className="lp-count">PLAN 0{index + 1} / 03</span>
          <h3>{example.title}</h3>
          <p>{example.description}</p>
          <div className="lp-outcome">
            <strong>{example.result}</strong>
            <span>0 hard constraint violations</span>
          </div>
        </div>
      </div>
    </section>
  );
}

const questions = [
  ['Can I try the planner without a guest list?', 'Yes. Create an account, verify your email and sign in. Choose “Load 400-guest sample” to start with a full venue, guests and rules. The preview above and the video are open to everyone.'],
  ['What if two guests need to sit apart?', 'Set a Keep apart rule. You can also keep guests together or lock a guest to a table. These rules must all hold for a plan to be published.'],
  ['Will a late RSVP change everyone’s table?', 'ShaadiOS tries to keep as many existing guests at their tables as possible. It then considers warmth preferences. The report tells you when the solver has proved the fewest possible moves.'],
  ['What if there are too few heated seats?', 'A guest who requires heat must have a heated table. If the rules cannot all be met, the last published plan stays available. Edit the draft, add heated capacity and try again.'],
  ['Can I share the seating plan with my venue?', 'Yes. Export the published assignments as a CSV for the venue team. ShaadiOS assigns tables, so you can still arrange individual chairs at the venue.'],
];

export function Landing({ onLogout }: { onLogout?: () => void } = {}) {
  const signedIn = Boolean(onLogout);
  const destination = signedIn ? '#planner' : '#signup';
  return (
    <div className="welcome" id="top">
      <a className="lp-skip" href="#how-it-works">Skip to how it works</a>
      <main>
        <div className="lp-hero">
          <img className="lp-photo" src="/images/winter-wedding.webp" alt="" fetchPriority="high" />
          <header className="lp-wrap lp-header">
            <Logo />
            <nav aria-label="Explore ShaadiOS">
              <a href="#how-it-works">How it works</a>
              <a href="#preview">Seating preview</a>
              <a href="#faq">FAQs</a>
            </nav>
            <div className="lp-access">
              {signedIn ? (
                <>
                  <a className="lp-return" href="#planner">Open planner</a>
                  <button type="button" className="lp-signout" onClick={onLogout}>Sign out</button>
                </>
              ) : (
                <>
                  <a href="#signin">Sign in</a>
                  <a className="lp-outline" href="#signup">Create account</a>
                </>
              )}
            </div>
          </header>
          <div className="lp-intro lp-wrap">
            <div className="lp-kicker">Winter wedding seating</div>
            <h1>Make room for<br /><em>everyone.</em></h1>
            <p>Keep families together, find warm tables for grandparents and welcome last-minute guests without reshuffling the whole wedding.</p>
            <div className="lp-actions">
              <a className="lp-cta" href={destination}>{signedIn ? 'Open planner' : 'Start planning'} <Arrow /></a>
              <a className="lp-watch" href={videoUrl} target="_blank" rel="noopener noreferrer" aria-label="Watch demo on YouTube (opens in a new tab)">
                <svg width="35" height="35" viewBox="0 0 36 36" aria-hidden="true">
                  <circle cx="18" cy="18" r="17" stroke="currentColor" strokeWidth="1.3" fill="none" />
                  <path fill="currentColor" d="M15 11.8 24 18l-9 6.2Z" />
                </svg>
                Watch demo
              </a>
            </div>
          </div>
        </div>
        <section className="lp-method" id="how-it-works" aria-label="How it works">
          <div className="lp-wrap lp-steps">
            {steps.map(s => (
              <div className="lp-step" key={s.title}>
                <svg viewBox="0 0 44 44" aria-hidden="true" width="44" height="44" stroke="currentColor"
                  strokeWidth="1.6" fill="none" strokeLinecap="round" strokeLinejoin="round">{s.art}</svg>
                <div><h2>{s.title}</h2><p>{s.copy}</p></div>
              </div>
            ))}
          </div>
        </section>
        <Preview />
        <section className="lp-faq lp-wrap" id="faq" aria-labelledby="faq-title">
          <div>
            <div className="lp-kicker">FAQs</div>
            <h2 id="faq-title">Before you start</h2>
            <a href={destination} className="lp-cta">{signedIn ? 'Open planner' : 'Create account'} <Arrow /></a>
          </div>
          <div>
            {questions.map(([q, answer]) => (
              <details key={q}><summary>{q}</summary><p>{answer}</p></details>
            ))}
          </div>
        </section>
      </main>
      <footer>
        <div className="lp-wrap lp-end">
          <Logo />
          <span>Built by Team Lard for AWS Winter Hacks</span>
          <nav aria-label="Project links">
            <a href={sourceUrl} target="_blank" rel="noopener noreferrer">GitHub</a>
            <a href={videoUrl} target="_blank" rel="noopener noreferrer">YouTube</a>
            <a href="#top">Back to top ↑</a>
          </nav>
        </div>
      </footer>
    </div>
  );
}
