
import { supabase } from './supabase.js';

const form = document.getElementById('loginForm');
const message = document.getElementById('message');
const button = document.getElementById('loginButton');

form.addEventListener('submit', async (event) => {

    event.preventDefault();

    const email = document.getElementById('email').value.trim();
    const password = document.getElementById('password').value;

    button.disabled = true;
    button.textContent = 'AUTENTICANDO...';
    message.textContent = '';

    try {

        const { data, error } =
            await supabase.auth.signInWithPassword({
                email,
                password
            });

        if (error) {
    console.error(error);
    throw new Error(error.message);
}
        }

        const { data: profile, error: profileError } =
            await supabase
                .from('profiles')
                .select('full_name, role')
                .eq('id', data.user.id)
                .single();

        if (profileError || !profile) {

            await supabase.auth.signOut();

            throw new Error(
                'Usuário sem perfil autorizado.'
            );
        }

        const roles = {
            manager: 'Gestor',
            technician: 'Técnico',
            client: 'Cliente'
        };

        if (!roles[profile.role]) {
            await supabase.auth.signOut();
            throw new Error('Perfil não autorizado.');
        }

        message.style.color = '#16803c';

        message.textContent =
            'Login realizado! Bem-vindo, ' +
            profile.full_name +
            ' | Perfil: ' +
            roles[profile.role];

    } catch (error) {

        message.style.color = '#c0392b';
        message.textContent = error.message;

    } finally {

        button.disabled = false;
        button.textContent = 'ACESSAR SISTEMA';

    }

});
