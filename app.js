/*
 * Employee Check-In Portal frontend
 * 1) Deploy Code.gs as a Google Apps Script web app.
 * 2) Paste the deployed /exec URL into SCRIPT_URL below.
 */
const SCRIPT_URL = "https://script.google.com/macros/s/AKfycbz4WUadMayJGRu1CBAtNbKAbrNYTf1_YglUwvZRH5Ajqc9PCI9AaXD6v8tQLt91FRF8Mw/exec";
const MAX_IMAGE_BYTES = 5_000_000;
const MAX_IMAGE_DIMENSION = 2560;
const JPEG_QUALITY = 0.94;

const form = document.getElementById("checkin-form");
const submitButton = document.getElementById("submit-button");
const statusBox = document.getElementById("status");
const fileInput = document.getElementById("photo-file");
const previewWrap = document.getElementById("preview-wrap");
const previewImage = document.getElementById("preview-image");
const photoName = document.getElementById("photo-name");
const transportForm = document.getElementById("transport-form");
const transportPayload = document.getElementById("transport-payload");
const responseFrame = document.getElementById("response-frame");
const cameraModal = document.getElementById("camera-modal");
const cameraVideo = document.getElementById("camera-video");
const cameraCanvas = document.getElementById("camera-canvas");
const cameraError = document.getElementById("camera-error");
const issueTypeSelect = document.getElementById("issue-type");
const otherIssueField = document.getElementById("other-issue-field");
const otherIssueInput = document.getElementById("other-issue");

let imageBase64 = "";
let currentPhotoName = "";
let cameraStream = null;
let cameraFacingMode = "environment";
let waitingNonce = null;
let responseTimeout = null;

function setStatus(message, type = "") {
  statusBox.textContent = message;
  statusBox.className = `status ${type}`.trim();
}

function setPhoto(dataUrl, name) {
  imageBase64 = dataUrl.split(",")[1] || "";
  currentPhotoName = name || "Check-in photo.jpg";
  previewImage.src = dataUrl;
  photoName.textContent = `${currentPhotoName} · ${(Math.round(imageBase64.length * 0.75 / 1024))} KB`;
  previewWrap.hidden = false;
  setStatus("Photo attached. Complete the form and submit.");
}

function clearPhoto() {
  imageBase64 = "";
  currentPhotoName = "";
  previewImage.removeAttribute("src");
  previewWrap.hidden = true;
  fileInput.value = "";
}

function loadImage(source) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("This image could not be opened. Please choose another photo."));
    image.src = source;
  });
}

async function compressImageSource(source) {
  const image = await loadImage(source);
  let longestSide = Math.max(image.naturalWidth, image.naturalHeight);
  let scale = Math.min(1, MAX_IMAGE_DIMENSION / longestSide);
  let canvas = document.createElement("canvas");
  let dataUrl = "";

  for (let attempt = 0; attempt < 7; attempt += 1) {
    const width = Math.max(1, Math.round(image.naturalWidth * scale));
    const height = Math.max(1, Math.round(image.naturalHeight * scale));
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { alpha: false });
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, width, height);
    context.drawImage(image, 0, 0, width, height);

    const quality = Math.max(0.76, JPEG_QUALITY - attempt * 0.025);
    dataUrl = canvas.toDataURL("image/jpeg", quality);
    const approxBytes = Math.floor((dataUrl.length - dataUrl.indexOf(",") - 1) * 0.75);
    if (approxBytes <= MAX_IMAGE_BYTES) return dataUrl;
    scale *= 0.88;
  }

  const finalBytes = Math.floor((dataUrl.length - dataUrl.indexOf(",") - 1) * 0.75);
  if (finalBytes > MAX_IMAGE_BYTES) {
    throw new Error("Photo is still larger than 5 MB after high-quality processing. Please choose another image.");
  }
  return dataUrl;
}

async function readAndCompressFile(file) {
  if (!file) return;
  if (!file.type || !file.type.startsWith("image/")) {
    throw new Error("Please select a valid image file.");
  }
  const source = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Could not read the selected photo."));
    reader.readAsDataURL(file);
  });
  const compressed = await compressImageSource(source);
  setPhoto(compressed, file.name.replace(/\.[^.]+$/, "") + ".jpg");
}

async function startCamera() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw new Error("Camera access is unavailable. Open this site over HTTPS or use Upload Photo.");
  }
  stopCamera();
  cameraError.textContent = "";
  cameraStream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      facingMode: { ideal: cameraFacingMode },
      width: { ideal: 2560 },
      height: { ideal: 1440 }
    }
  });
  cameraVideo.srcObject = cameraStream;
  cameraVideo.classList.toggle("mirrored", cameraFacingMode === "user");
  await cameraVideo.play();
}

function stopCamera() {
  if (cameraStream) {
    cameraStream.getTracks().forEach((track) => track.stop());
    cameraStream = null;
  }
  cameraVideo.srcObject = null;
}

function closeCamera() {
  cameraModal.classList.remove("active");
  cameraModal.setAttribute("aria-hidden", "true");
  stopCamera();
}

function makeNonce() {
  if (window.crypto && typeof window.crypto.randomUUID === "function") {
    return window.crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function isTrustedAppsScriptOrigin(origin) {
  try {
    const url = new URL(origin);
    return url.protocol === "https:" && (
      url.hostname === "script.google.com" ||
      url.hostname.endsWith(".googleusercontent.com") ||
      url.hostname === "googleusercontent.com"
    );
  } catch (_error) {
    return false;
  }
}

function resetFormAfterSuccess() {
  form.reset();
  otherIssueField.hidden = true;
  otherIssueInput.required = false;
  clearPhoto();
}

function updateOtherIssueVisibility() {
  const isOther = issueTypeSelect.value === "Other";
  otherIssueField.hidden = !isOther;
  otherIssueInput.required = isOther;
  if (!isOther) otherIssueInput.value = "";
}

issueTypeSelect.addEventListener("change", updateOtherIssueVisibility);

window.addEventListener("message", (event) => {
  const data = event.data;
  if (!isTrustedAppsScriptOrigin(event.origin)) return;
  if (!data || data.type !== "employee-checkin-result" || data.nonce !== waitingNonce) return;

  clearTimeout(responseTimeout);
  responseTimeout = null;
  waitingNonce = null;
  submitButton.disabled = false;

  if (data.ok) {
    setStatus(`✓ ${data.message || "Check-in saved successfully."} Request ID: ${data.requestId}`, "success");
    resetFormAfterSuccess();
  } else {
    setStatus(data.message || "The server could not save this record.", "error");
  }
});

document.getElementById("choose-photo").addEventListener("click", () => fileInput.click());
fileInput.addEventListener("change", async (event) => {
  const file = event.target.files && event.target.files[0];
  if (!file) return;
  try {
    setStatus("Preparing photo…", "pending");
    await readAndCompressFile(file);
  } catch (error) {
    clearPhoto();
    setStatus(error.message || "Could not process this photo.", "error");
  }
});

document.getElementById("remove-photo").addEventListener("click", () => {
  clearPhoto();
  setStatus("Photo removed. Attach a photo before submitting.");
});

document.getElementById("open-camera").addEventListener("click", async () => {
  cameraModal.classList.add("active");
  cameraModal.setAttribute("aria-hidden", "false");
  try {
    await startCamera();
  } catch (error) {
    cameraError.textContent = error.message || "Unable to access the camera.";
  }
});

document.getElementById("close-camera").addEventListener("click", closeCamera);
cameraModal.addEventListener("click", (event) => {
  if (event.target === cameraModal) closeCamera();
});

document.getElementById("switch-camera").addEventListener("click", async () => {
  cameraFacingMode = cameraFacingMode === "environment" ? "user" : "environment";
  try {
    await startCamera();
  } catch (error) {
    cameraError.textContent = error.message || "Could not switch camera.";
  }
});

document.getElementById("capture-photo").addEventListener("click", async () => {
  if (!cameraVideo.videoWidth || !cameraVideo.videoHeight) {
    cameraError.textContent = "Camera is not ready yet. Please try again.";
    return;
  }
  const maxSide = MAX_IMAGE_DIMENSION;
  const scale = Math.min(1, maxSide / Math.max(cameraVideo.videoWidth, cameraVideo.videoHeight));
  cameraCanvas.width = Math.round(cameraVideo.videoWidth * scale);
  cameraCanvas.height = Math.round(cameraVideo.videoHeight * scale);
  const context = cameraCanvas.getContext("2d", { alpha: false });
  if (cameraFacingMode === "user") {
    context.translate(cameraCanvas.width, 0);
    context.scale(-1, 1);
  }
  context.drawImage(cameraVideo, 0, 0, cameraCanvas.width, cameraCanvas.height);
  const source = cameraCanvas.toDataURL("image/jpeg", JPEG_QUALITY);
  try {
    const compressed = await compressImageSource(source);
    setPhoto(compressed, "Camera-snapshot.jpg");
    closeCamera();
  } catch (error) {
    cameraError.textContent = error.message || "Could not process the photo.";
  }
});

form.addEventListener("submit", (event) => {
  event.preventDefault();
  if (submitButton.disabled) return;

  const requestId = document.getElementById("request-id").value.trim();
  const tlId = document.getElementById("tl-id").value.trim();
  const wid = document.getElementById("wid").value.trim();
  const location = document.getElementById("location").value.trim();
  const qtyRaw = document.getElementById("qty").value.trim();
  const issueType = issueTypeSelect.value;
  const otherIssueType = otherIssueInput.value.trim();
  const remark = document.getElementById("remark").value.trim();
  const qty = Number(qtyRaw);

  if (!requestId || !tlId || !wid || !location || !qtyRaw || !Number.isInteger(qty) || qty < 1) {
    setStatus("Enter RequestID, TL ID, WID, Location and a whole-number Qty greater than zero.", "error");
    return;
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]{0,59}$/.test(requestId)) {
    setStatus("RequestID must be 1–60 characters and use only letters, numbers, dot, underscore, slash or hyphen.", "error");
    return;
  }
  if (!issueType) {
    setStatus("Please select an Issue Type.", "error");
    return;
  }
  if (issueType === "Other" && !otherIssueType) {
    setStatus("Please enter the Other Issue Type.", "error");
    otherIssueInput.focus();
    return;
  }
  if (!imageBase64) {
    setStatus("Please capture or upload a photo before submitting.", "error");
    return;
  }
  if (!SCRIPT_URL.startsWith("https://script.google.com/macros/s/") || SCRIPT_URL.includes("PASTE_")) {
    setStatus("Setup incomplete: add your deployed Apps Script /exec URL in app.js.", "error");
    return;
  }

  const nonce = makeNonce();
  const payload = {
    nonce,
    requestId,
    tlId,
    wid,
    location,
    qty,
    issueType,
    otherIssueType,
    remark,
    imageBase64,
    photoName: currentPhotoName
  };

  waitingNonce = nonce;
  submitButton.disabled = true;
  setStatus("Submitting record and uploading photo to Google Drive…", "pending");
  transportPayload.value = JSON.stringify(payload);
  transportForm.action = SCRIPT_URL;

  responseTimeout = setTimeout(() => {
    if (waitingNonce !== nonce) return;
    waitingNonce = null;
    submitButton.disabled = false;
    setStatus("No confirmation was received. Check your Google Sheet before submitting again to avoid a duplicate.", "error");
  }, 45000);

  transportForm.submit();
});

window.addEventListener("beforeunload", stopCamera);
