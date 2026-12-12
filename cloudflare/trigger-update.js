// Cloudflare Worker: starts the "Update highlights" GitHub workflow at 04:00 and 16:00 KST, on time.
// (GitHub's own schedule can start hours late; the schedule in update.yml stays as a backup and skips a slot
// this Worker already ran.)
//
// Set up once in the Cloudflare dashboard (steps in cloudflare/README.md):
//   - Cron Triggers (UTC):  0 19 * * *   and   0 7 * * *
//   - Secret GITHUB_TOKEN:  a fine-grained GitHub token for this repository only, "Actions: Read and write"

const REPO = 'blueblue1244/tennis-highlights';
const WORKFLOW = 'update.yml';

async function startUpdate(env) {
  const res = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/${WORKFLOW}/dispatches`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'tennis-highlights-trigger',
    },
    body: JSON.stringify({ ref: 'main' }),
  });
  if (res.status !== 204) throw new Error(`GitHub answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
}

export default {
  async scheduled(controller, env) {
    try {
      await startUpdate(env);
    } catch (err) {
      // one more try a little later; if that fails too, the backup schedule in update.yml runs the slot
      await new Promise((r) => setTimeout(r, 20000));
      await startUpdate(env);
    }
    console.log('update started', new Date(controller.scheduledTime).toISOString());
  },

  // opening the Worker's address only says it is there; it never starts a run
  async fetch() {
    return new Response('Tennis Highlights update trigger: runs at 04:00 and 16:00 KST.\n', {
      headers: { 'content-type': 'text/plain; charset=utf-8' },
    });
  },
};
