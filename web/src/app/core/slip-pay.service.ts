import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type { Observable } from 'rxjs';
import { environment } from '../../environments/environment';
import type { PaymentStatusView, SlipPayClaimOutcome, SlipPayCoverOutcome, SlipPayUnclaimOutcome, SlipPayConfig, SlipPayRole, SlipPayUploadResult, SlipPayView } from './slip-pay.model';

/**
 * Public routes behind the player pay page. The pay token (query) says which
 * session's bill the link is for; the viewer's LINE access token (header) is
 * their identity, which the server verifies with LINE. Any refusal is a bare
 * 404 and a throttled caller gets 429. Neither token is ever logged here.
 */
@Injectable({ providedIn: 'root' })
export class SlipPayService {
  private readonly http = inject(HttpClient);

  /** The token is encoded with encodeURIComponent, so it can carry any character and still reach the server whole. */
  private url(code: string, token: string, path = ''): string {
    return `${environment.apiBaseUrl}/sessions/${encodeURIComponent(code)}/slip-pay${path}?token=${encodeURIComponent(token)}`;
  }

  private headers(accessToken: string): HttpHeaders {
    return new HttpHeaders({ 'X-Line-Access-Token': accessToken });
  }

  /** No LINE header: LIFF has to be initialised with this id before any LINE identity exists. */
  config(code: string, token: string): Observable<SlipPayConfig> {
    return this.http.get<SlipPayConfig>(this.url(code, token, '/config'));
  }

  view(code: string, token: string, accessToken: string): Observable<SlipPayView> {
    return this.http.get<SlipPayView>(this.url(code, token), {
      headers: this.headers(accessToken),
    });
  }

  status(code: string, token: string, accessToken: string): Observable<PaymentStatusView> {
    return this.http.get<PaymentStatusView>(this.url(code, token, '/status'), {
      headers: this.headers(accessToken),
    });
  }

  /** Whether the viewing LINE account is the one that receives this bill's money. A refusal is the usual bare 404. */
  role(code: string, token: string, accessToken: string): Observable<SlipPayRole> {
    return this.http.get<SlipPayRole>(this.url(code, token, '/role'), {
      headers: this.headers(accessToken),
    });
  }

  claim(code: string, token: string, accessToken: string, playerId: string): Observable<{ outcome: SlipPayClaimOutcome }> {
    return this.http.post<{ outcome: SlipPayClaimOutcome }>(
      this.url(code, token, '/claim'),
      { playerId },
      { headers: this.headers(accessToken) },
    );
  }

  /** "Not my name": undoes the viewer's own pick so the name list shows again. */
  unclaim(code: string, token: string, accessToken: string): Observable<{ outcome: SlipPayUnclaimOutcome }> {
    return this.http.post<{ outcome: SlipPayUnclaimOutcome }>(this.url(code, token, '/unclaim'), {}, {
      headers: this.headers(accessToken),
    });
  }

  /** The viewer's slip for more than their share pays for exactly these people. */
  cover(code: string, token: string, accessToken: string, playerIds: string[]): Observable<{ outcome: SlipPayCoverOutcome }> {
    return this.http.post<{ outcome: SlipPayCoverOutcome }>(this.url(code, token, '/cover'), { playerIds }, {
      headers: this.headers(accessToken),
    });
  }

  /** The image goes up as the raw request body; the browser sets the File's own content type. */
  upload(code: string, token: string, accessToken: string, file: Blob, review = false): Observable<SlipPayUploadResult> {
    // `review`: the QR could not be read and the player asks the host to check the picture.
    const url = this.url(code, token, '/upload') + (review ? '&review=1' : '');
    return this.http.post<SlipPayUploadResult>(url, file, {
      headers: this.headers(accessToken),
    });
  }
}
