import axios, { AxiosInstance, AxiosRequestConfig, AxiosResponse, isAxiosError } from 'axios';
import type { ApiError } from '@/types';
import { REQUEST_TIMEOUT_MS } from '@/utils/constants';

class ApiClient {
  private instance: AxiosInstance;
  private apiBase = '';
  private managementKey = '';

  constructor() {
    this.instance = axios.create({
      timeout: REQUEST_TIMEOUT_MS,
      headers: { 'Content-Type': 'application/json' },
      withCredentials: true,
    });
    this.setupInterceptors();
  }

  setConfig(cfg: { apiBase: string; managementKey: string; timeout?: number }) {
    this.apiBase = cfg.apiBase;
    this.managementKey = cfg.managementKey;
    this.instance.defaults.timeout = cfg.timeout ?? REQUEST_TIMEOUT_MS;
  }

  private setupInterceptors() {
    this.instance.interceptors.request.use((config) => {
      if (this.apiBase) {
        config.baseURL = this.apiBase;
      }
      if (this.managementKey) {
        config.headers.Authorization = `Bearer ${this.managementKey}`;
      }
      return config;
    });

    this.instance.interceptors.response.use(
      (resp) => resp,
      (error) => Promise.reject(this.handleError(error))
    );
  }

  private handleError(error: unknown): ApiError {
    if (isAxiosError(error)) {
      const body = error.response?.data;
      const fromBody =
        typeof body === 'object' && body && typeof (body as { error?: unknown }).error === 'string'
          ? (body as { error: string }).error
          : null;
      const message = fromBody ?? error.message ?? 'Request failed';
      const apiError = new Error(message) as ApiError;
      apiError.name = 'ApiError';
      apiError.status = error.response?.status;
      apiError.code = error.code;
      apiError.details = body;
      if (error.response?.status === 401 && typeof window !== 'undefined') {
        window.dispatchEvent(new Event('unauthorized'));
      }
      return apiError;
    }
    const fallback = new Error(error instanceof Error ? error.message : 'Unknown error') as ApiError;
    fallback.name = 'ApiError';
    return fallback;
  }

  get<T>(url: string, config?: AxiosRequestConfig): Promise<T> {
    return this.instance.get<T>(url, config).then((r) => r.data);
  }

  post<T>(url: string, data?: unknown, config?: AxiosRequestConfig): Promise<T> {
    return this.instance.post<T>(url, data, config).then((r) => r.data);
  }

  put<T>(url: string, data?: unknown, config?: AxiosRequestConfig): Promise<T> {
    return this.instance.put<T>(url, data, config).then((r) => r.data);
  }

  delete<T>(url: string, config?: AxiosRequestConfig): Promise<T> {
    return this.instance.delete<T>(url, config).then((r) => r.data);
  }

  getRaw(url: string, config?: AxiosRequestConfig): Promise<AxiosResponse> {
    return this.instance.get(url, config);
  }
}

export const apiClient = new ApiClient();
