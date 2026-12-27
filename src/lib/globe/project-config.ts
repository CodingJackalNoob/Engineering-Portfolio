/**
 * Confirmed coordinates for projects that aren't in the CMS, keyed by slug.
 * CMS projects set latitude and longitude in the dashboard. Projects with
 * neither still get a pin, spread out for legibility, and their preview never
 * claims a place.
 */
export const projectGlobeLocations: Record<string, { latitude: number; longitude: number }> = {};

export type GlobeProjectSource = {
  id: string;
  slug: string;
  title: string;
  category: string;
  description: string;
  technologies: string[];
  image?: string;
  imageAlt?: string;
  location?: { latitude: number; longitude: number };
};

const spareLatitudes = [24, -14, 42, 6, -30, 54];

export function toGlobeProject(project: GlobeProjectSource, index: number) {
  const location = project.location ?? projectGlobeLocations[project.slug];
  const classification = `${project.category} ${project.technologies.join(' ')}`.toLowerCase();
  const categories = new Set<string>();
  if (/mechanical|robot|cad|mechanism|plotter|electromagnet/.test(classification)) categories.add('mechanism');
  if (/embedded|electronics|software|arduino|sensor|\bc\+\+\b|programming/.test(classification)) categories.add('signal');
  if (categories.size > 1) categories.add('system');

  return {
    id: project.id,
    slug: project.slug,
    title: project.title,
    category: project.category,
    description: project.description,
    technologies: project.technologies,
    image: project.image ?? '',
    imageAlt: project.imageAlt ?? `${project.title} project image`,
    categories: [...categories],
    location: location ?? null,
    pin: location ?? { latitude: spareLatitudes[index % spareLatitudes.length], longitude: ((index * 137.5 + 10) % 360) - 180 },
    href: `/projects/${project.slug}/`,
  };
}
