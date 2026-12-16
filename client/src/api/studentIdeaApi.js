import { API_BASE_URL, getAuthHeaders, getAuthToken } from './config.js';

export async function requestVideoPresign({ fileName, contentType, sizeBytes }) {
  const res = await fetch(`${API_BASE_URL}/student-ideas/presign-video`, {
    method: 'POST',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    credentials: 'include',
    body: JSON.stringify({ fileName, contentType, sizeBytes })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Failed to prepare video upload.');
  }
  return data;
}

export function uploadVideoDirectToObjectStorage(uploadUrl, file, contentType, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', uploadUrl, true);
    xhr.setRequestHeader('Content-Type', contentType || file.type || 'video/mp4');
    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && typeof onProgress === 'function') {
        onProgress(Math.round((evt.loaded / evt.total) * 100));
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new Error(`Cloud storage upload failed (${xhr.status})`));
    };
    xhr.onerror = () => reject(new Error('Network error uploading pitch video to object storage.'));
    xhr.send(file);
  });
}

export async function submitStudentIdeaApplication(companySlug, formData) {
  const headers = getAuthHeaders();
  const res = await fetch(`${API_BASE_URL}/student-ideas/apply/${encodeURIComponent(companySlug)}`, {
    method: 'POST',
    headers,
    credentials: 'include',
    body: formData
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || (data.details ? data.details.join(' ') : 'Failed to submit student idea application.'));
  }
  return data;
}

export async function fetchMyStudentIdeas(status = 'ALL') {
  const query = status && status !== 'ALL' ? `?status=${encodeURIComponent(status)}` : '';
  const res = await fetch(`${API_BASE_URL}/student-ideas/my-ideas${query}`, {
    method: 'GET',
    headers: getAuthHeaders(),
    credentials: 'include'
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Failed to fetch your student ideas.');
  }
  return data.ideas || [];
}

export async function fetchNbfcStudentIdeas(status = 'ALL') {
  const query = status && status !== 'ALL' ? `?status=${encodeURIComponent(status)}` : '';
  const res = await fetch(`${API_BASE_URL}/student-ideas/nbfc-queue${query}`, {
    method: 'GET',
    headers: getAuthHeaders(),
    credentials: 'include'
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Failed to fetch NBFC student idea queue.');
  }
  return data.ideas || [];
}

export async function fetchStudentIdeaById(id) {
  const res = await fetch(`${API_BASE_URL}/student-ideas/${encodeURIComponent(id)}`, {
    method: 'GET',
    headers: getAuthHeaders(),
    credentials: 'include'
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Access denied or idea not found.');
  }
  return data.idea;
}

export async function submitStudentIdeaReview(id, { decision, notes }) {
  const res = await fetch(`${API_BASE_URL}/student-ideas/${encodeURIComponent(id)}/review`, {
    method: 'POST',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    credentials: 'include',
    body: JSON.stringify({ decision, notes })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Failed to submit NBFC review decision.');
  }
  return data;
}

export function getPrivateStudentVideoUrl(id) {
  const token = getAuthToken();
  const q = token ? `?token=${encodeURIComponent(token)}` : '';
  return `${API_BASE_URL}/student-ideas/${encodeURIComponent(id)}/video${q}`;
}

export function getPrivateStudentDocUrl(id, docType) {
  const token = getAuthToken();
  const q = token ? `?token=${encodeURIComponent(token)}` : '';
  return `${API_BASE_URL}/student-ideas/${encodeURIComponent(id)}/document/${encodeURIComponent(docType)}${q}`;
}

export function getPrivateStudentFeedbackPdfUrl(id) {
  const token = getAuthToken();
  const q = token ? `?token=${encodeURIComponent(token)}` : '';
  return `${API_BASE_URL}/student-ideas/${encodeURIComponent(id)}/feedback-pdf${q}`;
}
