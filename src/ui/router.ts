/** Tiny hash router: `#/` (projects) and `#/project/<id>` (editor). */
import { shallowRef } from 'vue';

export type Route = { name: 'home' } | { name: 'editor'; projectId: string };

function parse(hash: string): Route {
  const m = hash.match(/^#\/project\/([^/?#]+)/);
  return m ? { name: 'editor', projectId: decodeURIComponent(m[1]) } : { name: 'home' };
}

export const route = shallowRef<Route>(parse(location.hash));
window.addEventListener('hashchange', () => (route.value = parse(location.hash)));

export function navigate(r: Route) {
  location.hash = r.name === 'home' ? '#/' : `#/project/${encodeURIComponent(r.projectId)}`;
}
