import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';

export interface VnpayEnvConfig {
  vnp_TmnCode: string;
  vnp_HashSecret: string;
  vnp_Url: string;
  vnp_ReturnUrl: string;
  vnp_IpnUrl: string;
}

export interface CreateVnpayPaymentParams {
  transactionReference: string;
  amountVnd: number;
  orderDescription: string;
  clientIp: string;
  orderType?: string;
  bankCode?: string;
  language?: 'vn' | 'en';
  createdAt?: Date;
}

export interface VnpayReturnQuery {
  [key: string]: string | undefined;
}

export interface QueryDrRequest {
  orderId: string;
  transDate: string;
}

export interface RefundRequest {
  orderId: string;
  transDate: string;
  amount: number;
  transType: '02' | '03';
  user: string;
}

export interface VnpayApiResponse {
  vnp_ResponseCode: string;
  vnp_Command: string;
  vnp_TmnCode: string;
  vnp_TxnRef: string;
  vnp_Amount: string;
  vnp_OrderInfo: string;
  vnp_ResponseId: string;
  vnp_Message: string;
  vnp_SecureHash: string;
  [key: string]: string | undefined;
}

@Injectable()
export class VnpayService {
  createPaymentUrl(input: CreateVnpayPaymentParams) {
    if (!input.transactionReference.trim()) {
      throw new InternalServerErrorException(
        'Mã tham chiếu giao dịch VNPAY không được để trống',
      );
    }
    if (!Number.isSafeInteger(input.amountVnd) || input.amountVnd <= 0) {
      throw new InternalServerErrorException(
        'Số tiền thanh toán VNPAY phải là số nguyên dương tính bằng VND',
      );
    }
    if (!input.orderDescription.trim() || !input.clientIp.trim()) {
      throw new InternalServerErrorException(
        'Thiếu mô tả đơn hàng hoặc địa chỉ IP khi tạo thanh toán VNPAY',
      );
    }

    const config = this.getConfig();
    const amount = input.amountVnd * 100;
    if (!Number.isSafeInteger(amount)) {
      throw new InternalServerErrorException(
        'Số tiền vượt quá giới hạn hỗ trợ của VNPAY',
      );
    }

    const params: Record<string, string> = {
      vnp_Version: '2.1.0',
      vnp_Command: 'pay',
      vnp_TmnCode: config.vnp_TmnCode,
      vnp_Amount: String(amount),
      vnp_CurrCode: 'VND',
      vnp_TxnRef: input.transactionReference,
      vnp_OrderInfo: input.orderDescription,
      vnp_OrderType: input.orderType ?? 'other',
      vnp_Locale: input.language ?? 'vn',
      vnp_ReturnUrl: config.vnp_ReturnUrl,
      vnp_IpAddr: input.clientIp,
      vnp_CreateDate: this.formatVnpayDate(input.createdAt ?? new Date()),
    };

    if (input.bankCode) {
      params.vnp_BankCode = input.bankCode;
    }

    const query = this.buildQueryString(params);
    const secureHash = this.createSecureHash(query, config.vnp_HashSecret);
    const paymentUrl = new URL(config.vnp_Url);
    paymentUrl.search = `${query}&vnp_SecureHash=${secureHash}`;

    return {
      transactionReference: input.transactionReference,
      paymentUrl: paymentUrl.toString(),
    };
  }

  verifyReturn(query: VnpayReturnQuery) {
    const secureHash = query.vnp_SecureHash;
    if (
      typeof secureHash !== 'string' ||
      !/^[a-f0-9]{128}$/i.test(secureHash)
    ) {
      return false;
    }

    const config = this.getConfig();
    if (query.vnp_TmnCode !== config.vnp_TmnCode) {
      return false;
    }

    const signedParams: Record<string, string> = {};
    for (const [key, value] of Object.entries(query)) {
      if (key === 'vnp_SecureHash' || key === 'vnp_SecureHashType') {
        continue;
      }
      if (key.startsWith('vnp_')) {
        if (typeof value !== 'string') {
          return false;
        }
        signedParams[key] = value;
      }
    }

    const expectedHash = this.createSecureHash(
      this.buildQueryString(signedParams),
      config.vnp_HashSecret,
    );
    const expected = Buffer.from(expectedHash, 'hex');
    const received = Buffer.from(secureHash, 'hex');

    return (
      expected.length === received.length &&
      timingSafeEqual(expected, received)
    );
  }

  private getConfig(): VnpayEnvConfig {
    const config: VnpayEnvConfig = {
      vnp_TmnCode:
        process.env.VNP_TMN_CODE?.trim() ??
        process.env.VNPAY_TMN_CODE?.trim() ??
        '',
      vnp_HashSecret:
        process.env.VNP_HASH_SECRET?.trim() ??
        process.env.VNPAY_HASH_SECRET?.trim() ??
        '',
      vnp_Url:
        process.env.VNP_PAYMENT_URL?.trim() ??
        process.env.VNPAY_PAYMENT_URL?.trim() ??
        '',
      vnp_ReturnUrl:
        process.env.VNP_RETURN_URL?.trim() ??
        process.env.VNPAY_RETURN_URL?.trim() ??
        '',
      vnp_IpnUrl:
        process.env.VNP_IPN_URL?.trim() ??
        process.env.VNPAY_IPN_URL?.trim() ??
        '',
    };

    if (
      !config.vnp_TmnCode ||
      !config.vnp_HashSecret ||
      !config.vnp_Url ||
      !config.vnp_ReturnUrl ||
      !config.vnp_IpnUrl
    ) {
      throw new InternalServerErrorException(
        'Thiếu cấu hình VNPAY bắt buộc trong biến môi trường',
      );
    }

    const urls = [
      ['VNP_PAYMENT_URL', config.vnp_Url],
      ['VNP_RETURN_URL', config.vnp_ReturnUrl],
      ['VNP_IPN_URL', config.vnp_IpnUrl],
    ] as const;
    for (const [name, value] of urls) {
      let url: URL;
      try {
        url = new URL(value);
      } catch {
        throw new InternalServerErrorException(
          `${name} không phải URL hợp lệ`,
        );
      }

      const isLocalhost =
        url.hostname === 'localhost' || url.hostname === '127.0.0.1';
      if (
        (!isLocalhost && url.protocol !== 'https:') ||
        url.username ||
        url.password ||
        /[<>]|your-public-backend/i.test(value)
      ) {
        throw new InternalServerErrorException(
          `${name} phải là URL HTTPS thực tế, không dùng placeholder`,
        );
      }
    }

    return config;
  }

  private buildQueryString(params: Record<string, string>) {
    return Object.keys(params)
      .sort()
      .map(
        (key) =>
          `${encodeURIComponent(key)}=${encodeURIComponent(params[key]).replace(/%20/g, '+')}`,
      )
      .join('&');
  }

  private createSecureHash(query: string, hashSecret: string) {
    return createHmac('sha512', hashSecret).update(query, 'utf8').digest('hex');
  }

  private formatVnpayDate(date: Date) {
    if (Number.isNaN(date.getTime())) {
      throw new InternalServerErrorException(
        'Thời gian tạo giao dịch VNPAY không hợp lệ',
      );
    }

    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(date);
    const value = (type: Intl.DateTimeFormatPartTypes) =>
      parts.find((part) => part.type === type)?.value ?? '';

    return `${value('year')}${value('month')}${value('day')}${value('hour')}${value('minute')}${value('second')}`;
  }
}
