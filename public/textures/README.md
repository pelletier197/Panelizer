# Finish textures

Photo textures for the material finishes, from [ambientCG](https://ambientcg.com),
licensed under [Creative Commons CC0 1.0 Universal](https://docs.ambientcg.com/license/)
(public domain: free to use, modify and redistribute, no attribution required —
credited here anyway).

Two sets per finish, re-encoded as WebP:

- For editing (`<id>-color.webp`, `<id>-normal.webp`): the 1K JPG set's colour
  map at 1024 px and, where the surface has relief worth showing, its OpenGL
  normal map at 512 px.
- For the presentation view, fetched only when it opens (`<id>-color-2k.webp`,
  `<id>-normal-2k.webp`, `<id>-gloss.webp`): the 2K JPG set's colour map at
  2048 px, normal map at 1024 px, and roughness map at 512 px (none for granite,
  which is evenly polished).

| File | ambientCG asset |
| --- | --- |
| `oak-*` | [Wood049](https://ambientcg.com/view?id=Wood049) |
| `walnut-*` | [Wood051](https://ambientcg.com/view?id=Wood051) |
| `cherry-*` | [Wood026](https://ambientcg.com/view?id=Wood026) |
| `maple-*` | [Wood095](https://ambientcg.com/view?id=Wood095) |
| `birch-*` | [Wood050](https://ambientcg.com/view?id=Wood050) |
| `pine-*` | [Wood092](https://ambientcg.com/view?id=Wood092) |
| `marble-*` | [Marble005](https://ambientcg.com/view?id=Marble005) |
| `granite-*` | [Granite002A](https://ambientcg.com/view?id=Granite002A) |
| `concrete-*` | [Concrete034](https://ambientcg.com/view?id=Concrete034) |
| `terrazzo-*` | [Terrazzo013](https://ambientcg.com/view?id=Terrazzo013) |
| `brushed-*` | [Metal009](https://ambientcg.com/view?id=Metal009) |
| `raw-*` | [Metal041A](https://ambientcg.com/view?id=Metal041A) |

## Supplier decors

Melamine decors the board supplier ([Darel](https://www.darel.ro/pal-si-blaturi/pal-melaminat/pal-melaminat-decor-lemn.html))
sells under the maker's codes. The images come from the maker's own catalogue
(EGGER), at print resolution: a 4096 px square crop of the decor scan,
downscaled to 1024 px for the editing set and kept at 2048 px for the
presentation set. The grain runs up and down in the source, so the variant
turns it to lie along the part, and one repeat covers a full 2800 mm board so
a seam lands off the panel. Only a colour map: the surfaces are smooth enough
not to need relief, and there is no gloss map. Decor images © EGGER.

| File | Decor | Source scan |
| --- | --- | --- |
| `h3043-*` | Eucalipt Maro Inchis (H3043) | [EGGER PIM](https://cdn.egger.com/img/pim/8854393815070/8854535536670/original.jpg?width=4096&srcext=png) |
| `h1732-*` | Mesteacan Nisip (H1732) | [EGGER PIM](https://cdn.egger.com/img/pim/8854532096030/8854532128798/original.jpg?width=4096&srcext=png) |
