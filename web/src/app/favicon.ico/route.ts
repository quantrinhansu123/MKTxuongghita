import { NextResponse } from 'next/server';

export function GET(request: Request) {
  return NextResponse.redirect(new URL('/vietnhat-logo.png', request.url), 307);
}
