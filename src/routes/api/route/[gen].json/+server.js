import Routes from '$lib/data/routes.json';
import InsurgenceRoutes from '$lib/data/insurgence/routes.json';

// One Insurgence route list is shared by every difficulty
const routeFor = (gen) =>
  gen.startsWith('insurgence') ? InsurgenceRoutes : Routes[gen];

export async function GET({ params }) {
  const { gen } = params;
  const route = routeFor(gen);

  if (!route) return new Response('', { status: 404 });

  return new Response(JSON.stringify(route), {
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 's-maxage=1, stale-while-revalidate'
    }
  });
}
