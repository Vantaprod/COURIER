export type Role = 'CUSTOMER' | 'RIDER' | 'DISPATCHER' | 'ADMIN';

export interface Principal {
  id: string;
  email: string;
  fullName: string;
  role: Role;
}

declare module 'fastify' {
  interface FastifyRequest {
    principal: Principal | null;
  }
}
