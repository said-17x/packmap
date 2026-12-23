// A made-up town in the format of the OpenStreetMap server.
const lat = -19.83, lon = 34.85, at = (y, x) => ({ lat: lat + y / 1000, lon: lon + x / 1000 }), way = (tags, ...p) => ({ type: 'way', tags, geometry: p.map(([y, x]) => at(y, x)) });
const roads = [];
for (let i = -9; i <= 9; i += 3) {
  const main = i === 0;
  roads.push(way({ highway: main ? 'primary' : 'residential', name: main ? 'Avenida do Porto' : `Rua ${i + 10}` }, [i, -14], [i, 0], [i + 1, 14]));
  roads.push(way({ highway: main ? 'secondary' : 'residential', name: main ? 'Avenida da Praia' : `Rua ${i + 30}` }, [-10, i * 1.4], [10, i * 1.4 + 0.6]));
}
export const town = {
  elements: [...roads,
    way({ waterway: 'river', name: 'Rio Novo' }, [-10, 9], [-4, 10.5], [2, 9.5], [10, 12]),
    way({ natural: 'water' }, [4, -11], [7, -12], [8, -8], [5, -7], [4, -11]),
    way({ leisure: 'park' }, [-8, 1], [-4, 1], [-4, 6], [-8, 6], [-8, 1]),
    way({ highway: 'path' }, [-8, 1], [-6, 3], [-4, 6]),
    { type: 'node', ...at(-1, -3), tags: { place: 'town', name: 'Praia Nova' } },
    { type: 'node', ...at(5, 3), tags: { amenity: 'hospital', name: 'Hospital Central' } }],
};
export const centre = { lat, lon };
