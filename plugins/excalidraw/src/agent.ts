/**
 * Excalidraw's guide for agents (PEN-296 T5): its block's `agentGuide`, `guide.md`, which every
 * host bundles from here (`@penmoss/plugins`' SHIPPED_AGENT_FILES), as Pages' is.
 */

/** How to write a drawing's `.excalidraw` source: what agents read in its block tools' words. */
export const EXCALIDRAW_GUIDE = `A drawing's source is an Excalidraw scene, JSON: {"type": "excalidraw", "version": 2, "elements": [...], "appState": {"viewBackgroundColor": "#ffffff"}, "files": {}}.
- Each element needs only its essentials; Excalidraw fills in the rest when it draws: {"id": "box1", "type": "rectangle", "x": 0, "y": 0, "width": 200, "height": 80}. Types: rectangle, ellipse, diamond, text, arrow, line.
- Text: {"type": "text", "x": 20, "y": 30, "text": "Hello", "fontSize": 20}. To label a shape, give the text "containerId": "box1" and the shape "boundElements": [{"type": "text", "id": "<text's id>"}].
- Arrows and lines: {"type": "arrow", "x": 200, "y": 40, "points": [[0, 0], [120, 0]]}, points relative to x and y. To join two shapes, give the arrow "startBinding": {"elementId": "box1", "focus": 0, "gap": 4} and "endBinding" likewise.
- Colours: "strokeColor" and "backgroundColor" as #rrggbb, "fillStyle": "solid" or "hachure". Lay shapes out on a grid with room between them; y grows downwards.
- To change a drawing, read its source with read_excalidraw, change the elements, and give the whole scene to update_excalidraw: its picture is drawn again from it.`;
