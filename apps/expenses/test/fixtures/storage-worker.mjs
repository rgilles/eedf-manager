import { GoogleStorage } from '../../server/google.mjs';

export default {
  async fetch(request, env) {
    try {
      const google = new GoogleStorage(JSON.parse(env.CONFIG));
      await google.authorize({ email: 'member@gmail.com' });
      return Response.json({ choices: await google.choices(), expenses: await google.expenses() });
    } catch (error) {
      // Only fixture credentials are loaded by this local runtime test.
      return Response.json({ error: error.message }, { status: 502 });
    }
  },
};
