import axios from 'axios'
import { resolveApiBaseUrl } from '../services/api-base-url'

export const apiClient = axios.create({
  baseURL: resolveApiBaseUrl(import.meta.env.VITE_API_BASE_URL, import.meta.env.PROD),
  headers: {
    'Content-Type': 'application/json',
  },
})
