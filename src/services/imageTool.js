import html2canvas from 'html2canvas';

// Placeholder image generation helper. In this assignment setup we focus on
// wiring the generateImage tool end-to-end. This helper currently just
// echoes the anchor image data so the UI path (display, enlarge, download)
// is testable without requiring external image-generation quotas.

export async function generateImageFromAnchor(anchorImage, prompt) {
  // In a real deployment, call an image generation API (e.g. Google Imagen)
  // here using the prompt + anchorImage. For now we simply return the
  // original anchor image as the "generated" one.
  return {
    data: anchorImage.data,
    mimeType: anchorImage.mimeType,
    name: anchorImage.name || 'generated-image',
    prompt,
  };
}

export async function downloadImageElement(imgElement, filename) {
  if (!imgElement) return;
  const canvas = await html2canvas(imgElement);
  const dataUrl = canvas.toDataURL('image/png');
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = filename || 'image.png';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

