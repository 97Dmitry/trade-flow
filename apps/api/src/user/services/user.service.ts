import { Injectable, ConflictException } from '@nestjs/common';
import { AppDataSource } from '../../data-source';
import { UserEntity } from '../entities/user.entity';
import { PasswordService } from './password.service';
import { RegisterInputDTO } from '../dto/register-input.dto';

@Injectable()
export class UserService {
  private get repo() {
    return AppDataSource.getRepository(UserEntity);
  }

  constructor(private readonly passwordService: PasswordService) {}

  async findByEmail(email: string): Promise<UserEntity | null> {
    const normalized = email.trim().toLowerCase();
    return this.repo.findOneBy({ email_normalized: normalized });
  }

  async findById(id: string): Promise<UserEntity | null> {
    return this.repo.findOneBy({ id });
  }

  async register(input: RegisterInputDTO): Promise<UserEntity> {
    const normalized = input.email.trim().toLowerCase();

    const passwordHash = await this.passwordService.hash(input.password);

    const user = this.repo.create({
      email_normalized: normalized,
      password_hash: passwordHash,
      display_name: input.displayName,
      status: 'active',
    });

    try {
      return await this.repo.save(user);
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === '23505')
        throw new ConflictException('Регистрация недоступна');
      throw error;
    }
  }

  async validatePassword(email: string, password: string): Promise<UserEntity | null> {
    const user = await this.findByEmail(email);
    if (!user || user.status !== 'active') {
      await this.passwordService.hash(password);
      return null;
    }

    const valid = await this.passwordService.verify(password, user.password_hash);
    if (!valid) {
      return null;
    }

    return user;
  }
}
